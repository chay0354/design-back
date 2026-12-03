import { getAdmin, unwrap, fetchAll } from './supabaseAdmin.js'
import { ALIEXPRESS_ISRAEL_COOKIE, isBlockedHtml, scrapePage } from '../scraperFetch.js'
import { isThemeProductsRowId, swapThemeLink, themeLinks, versionForPackageId } from './themeProducts.js'
import { convertLinks, needsAffiliate, withAffiliate } from './affiliate/index.js'
import { mapRowItems } from './affiliate/apply.js'
import { logChange } from './changeLog.js'
import { purchaseCounts } from './purchases.js'
import { getSetting, setSetting } from './settings.js'
import { escapeHtml, layout, sendEmail, siteUrl, button } from './email.js'

/**
 * Weekly product link monitor.
 *
 * Supplier sites (mostly AliExpress) often block automated requests, so a link
 * is reported broken only on a clear signal — 404/410, a "product not available"
 * page, or a redirect away from the product — and only when a second check a
 * few seconds later agrees. Blocks, captchas and timeouts are "unverified",
 * never "broken", so the admin is not flooded with false alarms.
 */

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const TIMEOUT_MS = 15000
const RECHECK_DELAY_MS = 3000
// The scraping service limits parallel requests; stay under it.
const CONCURRENCY = 4
export const RUN_INTERVAL_DAYS = 7

const REMOVED_PATTERNS = [
  /this (item|product) is no longer available/i,
  /sorry, this (item|product)/i,
  /item[_-]?not[_-]?found/i,
  /product[_-]?not[_-]?found/i,
  /"(?:isOffline|itemOffline|offline)"\s*:\s*true/i,
  /המוצר (?:אינו|לא) זמין/,
  /הפריט (?:אינו|לא) זמין/,
  /page not found/i,
]

// Structured "out of stock" signals only (shops ship translated texts in every page).
const OUT_OF_STOCK_PATTERNS = [
  /property=["'](?:og|product):availability["']\s+content=["'](?:out ?of ?stock|oos|sold ?out)["']/i,
  /"availability"\s*:\s*"(?:https?:\/\/schema\.org\/)?(?:OutOfStock|SoldOut)"/i,
  /"(?:isSoldOut|soldOut)"\s*:\s*true/i,
  /"totalAvailQuantity"\s*:\s*0[,}]/,
]
export const OUT_OF_STOCK_PROBLEM = 'אזל מהמלאי'
export const VARIANT_PROBLEM = 'הגוון או הדגם שנבחר אינו זמין'
export const NO_SHIPPING_PROBLEM = 'לא זמין למשלוח לישראל'

const NO_SHIPPING_PATTERNS = [
  /can(?:no|['’])t be (?:shipped|delivered) to/i,
  /(?:does|do)(?: no|n['’])t (?:ship|deliver) to/i,
  /no (?:shipping|delivery) (?:to|available)/i,
  /not available (?:in|for) your (?:country|region|location)/i,
  /"(?:deliveryDisabled|noDelivery|unreachable|notDeliverable)"\s*:\s*true/i,
]

/** The SKU chosen for the package, when the link names one (skuId=… or inside pdp_npi). */
export function selectedSkuId(url) {
  const value = String(url || '')
  const direct = value.match(/[?&](?:skuId|sku_id)=(\d{8,})/i)?.[1]
  if (direct) return direct
  try {
    const npi = decodeURIComponent(new URL(value).searchParams.get('pdp_npi') || '')
    return npi.match(/!(12\d{12,17})!/)?.[1] || null
  } catch {
    return null
  }
}

/**
 * Availability details on an AliExpress page seen from Israel: the chosen
 * variant, shipping to Israel, its cost and estimated delivery time.
 */
export function aliexpressAvailability(page, url) {
  const details = { variant: null, shipping: 'unknown', shippingCost: '', delivery: '' }
  const sku = selectedSkuId(url)
  if (sku && /"skuId"\s*:\s*"?\d/.test(page)) {
    const at = page.search(new RegExp(`"skuId"\\s*:\\s*"?${sku}"?`))
    if (at < 0) details.variant = 'unavailable'
    else {
      const qty = page.slice(at, at + 800).match(/"availQuantity"\s*:\s*(\d+)/)?.[1]
      details.variant = qty === '0' ? 'unavailable' : 'ok'
    }
  }
  if (NO_SHIPPING_PATTERNS.some((re) => re.test(page))) details.shipping = 'none'
  else {
    const free = /free (?:shipping|delivery)|"freeShipping"\s*:\s*true/i.test(page)
    const cost = page.match(/"(?:displayAmount|formatedAmount|freightAmount)"\s*:\s*"([^"]{1,30})"/)?.[1]
    const min = page.match(/"deliveryDayMin"\s*:\s*(\d+)/)?.[1]
    const max = page.match(/"deliveryDayMax"\s*:\s*(\d+)/)?.[1]
    if (free || cost || max) {
      details.shipping = 'ok'
      details.shippingCost = free ? 'משלוח חינם' : cost || ''
      details.delivery = max ? `${min && min !== max ? `${min}–` : ''}${max} ימים` : ''
    }
  }
  // The store's positive feedback, when the page shows it (e.g. "positiveRate":"96.8%").
  const rate = page.match(/"(?:positiveRate|sellerPositiveRate|storePositiveRate)"\s*:\s*"?(\d{2,3}(?:\.\d+)?)\s*%?"?/)?.[1]
  if (rate && Number(rate) <= 100) details.storeRating = Number(rate)
  return details
}

const ERROR_URL_PATTERNS = [/\/error\//i, /404/, /item-not-found/i, /notfound/i]

const PRODUCT_ID_RE = /\/item\/(\d+)\.html/i

/** A live AliExpress page: is the chosen variant available, and does it ship to Israel? */
function availabilityResult(page, url) {
  const details = aliexpressAvailability(page, url)
  if (details.variant === 'unavailable') return { status: 'broken', problem: VARIANT_PROBLEM, details }
  if (details.shipping === 'none') return { status: 'broken', problem: NO_SHIPPING_PROBLEM, details }
  return { status: 'ok', problem: '', details }
}

export function classifyResponse({ status, finalUrl, originalUrl, html }) {
  if (status === 404 || status === 410) return { status: 'broken', problem: `השרת החזיר שגיאה ${status}` }
  if (status === 403 || status === 429) return { status: 'unverified', problem: 'האתר חסם בדיקה אוטומטית' }
  if (status >= 500) return { status: 'unverified', problem: `שגיאת שרת זמנית (${status})` }
  if (status >= 400) return { status: 'broken', problem: `השרת החזיר שגיאה ${status}` }

  if (finalUrl && ERROR_URL_PATTERNS.some((re) => re.test(new URL(finalUrl).pathname))) {
    return { status: 'broken', problem: 'הקישור מפנה לעמוד שגיאה' }
  }

  const originalId = originalUrl?.match(PRODUCT_ID_RE)?.[1]
  const finalId = finalUrl?.match(PRODUCT_ID_RE)?.[1]
  if (originalId && finalUrl && !finalId) {
    try {
      const path = new URL(finalUrl).pathname
      if (path === '/' || path === '') return { status: 'broken', problem: 'הקישור מפנה לדף הבית — המוצר הוסר' }
    } catch {
      // ignore unparsable redirect targets
    }
  }

  if (html) {
    // AliExpress ships its whole translation table (including "item is not
    // available" messages) inside every page, so strip it before matching.
    const page = html.replace(/"i18nMap"\s*:\s*\{[^}]*\}/g, '')
    // The page exists but the product cannot be bought right now.
    if (OUT_OF_STOCK_PATTERNS.some((re) => re.test(page))) return { status: 'broken', problem: OUT_OF_STOCK_PROBLEM }
    if (originalId) {
      const ogTitle = page.match(/property=["']og:title["']\s+content=["']([^"']*)["']/i)
      // A live product page always has a title; a removed one has an empty one.
      if (ogTitle && ogTitle[1].trim()) return availabilityResult(page, originalUrl)
      // Pages rendered in a browser sometimes drop og:title but keep the product name.
      const subject = page.match(/"subject"\s*:\s*"([^"]{3,})"/)
      const title = page.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || ''
      const realTitle = title.length > 15 && !/^(aliexpress|עליאקספרס)\b[^|]*$/i.test(title) && !/captcha|verify|punish/i.test(title)
      if (!ogTitle && (subject || realTitle) && !isBlockedHtml(page)) return availabilityResult(page, originalUrl)
      if (ogTitle && !isBlockedHtml(page)) {
        return { status: 'broken', problem: 'המוצר אינו זמין יותר אצל הספק' }
      }
    }
    if (REMOVED_PATTERNS.some((re) => re.test(page))) {
      return { status: 'broken', problem: 'המוצר אינו זמין יותר אצל הספק' }
    }
    if (isBlockedHtml(page)) return { status: 'unverified', problem: 'האתר חסם בדיקה אוטומטית' }
  }

  return { status: 'ok', problem: '' }
}

async function directCheck(url) {
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'he-IL,he;q=0.9,en;q=0.8',
        ...(/aliexpress\./i.test(url) ? { Cookie: ALIEXPRESS_ISRAEL_COOKIE } : {}),
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const html = response.ok ? (await response.text()).slice(0, 1500000) : ''
    const result = classifyResponse({ status: response.status, finalUrl: response.url, originalUrl: url, html })
    return { ...result, httpStatus: response.status }
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
    return {
      status: 'unverified',
      problem: timedOut ? 'אתר הספק לא ענה בזמן' : 'לא הצלחנו להתחבר לאתר הספק',
      httpStatus: null,
    }
  }
}

/** The same AliExpress product on the global site (often less protected than he./ru./…). */
function aliexpressAlternate(url) {
  const id = url.match(PRODUCT_ID_RE)?.[1]
  if (!id || !/aliexpress\./i.test(url)) return null
  const alternate = `https://www.aliexpress.com/item/${id}.html`
  return url.startsWith(alternate) ? null : alternate
}

async function checkOnce(url, { thorough = false } = {}) {
  const direct = await directCheck(url)
  if (direct.status !== 'unverified') return direct

  // Blocked, timed out or unreachable — try the scraping service, and say why when it fails too.
  // The admin's deep re-check: every mode for the link, then the global AliExpress page — within ~100s.
  const deadline = thorough ? Date.now() + 85000 : Infinity
  const candidates = thorough
    ? [{ url, modes: ['premium', 'stealth', 'stealth-il'] }, { url: aliexpressAlternate(url), modes: ['stealth'] }].filter((c) => c.url)
    : [{ url }]
  let reason = ''
  for (const { url: candidate, modes } of candidates) {
    const scraped = await scrapePage(candidate, { thorough, deadline, modes })
    if (scraped.html) {
      return { ...classifyResponse({ status: 200, finalUrl: candidate, originalUrl: url, html: scraped.html }), httpStatus: direct.httpStatus }
    }
    if (scraped.targetStatus) {
      return { status: 'broken', problem: `השרת החזיר שגיאה ${scraped.targetStatus}`, httpStatus: scraped.targetStatus }
    }
    reason = scraped.reason
  }
  return {
    status: 'unverified',
    problem: [direct.problem, reason].filter(Boolean).join(' · ') || 'הבדיקה לא הצליחה מסיבה לא ידועה',
    httpStatus: direct.httpStatus,
  }
}

/** Checks a link, and re-checks before ever calling it broken. */
export async function checkLink(url, { delay = RECHECK_DELAY_MS, thorough = false } = {}) {
  const first = await checkOnce(url, { thorough })
  // A deep check already tried every route; a second pass would not fit the time limit.
  if (first.status !== 'broken' || thorough) return first
  await new Promise((resolve) => setTimeout(resolve, delay))
  const second = await checkOnce(url)
  return second.status === 'broken' ? second : { ...second, status: second.status === 'ok' ? 'ok' : 'unverified' }
}

/**
 * Every shopping-list link: one row per list + url. A theme with a product list
 * ("theme-products:…") is checked once per link for all its colors and wall types;
 * its older per-color packages are skipped.
 */
export async function collectLinks() {
  const packages = await fetchAll('app_packages', (q) => q.select('id, data').order('sort_order'))
  const themeRows = new Set(packages.filter((row) => isThemeProductsRowId(row.id)).map((row) => row.id))
  const links = new Map()
  const add = (entry) => {
    const key = `${entry.package_id}::${entry.url}`
    if (!links.has(key)) links.set(key, entry)
  }
  for (const row of packages) {
    const pkg = row.data || {}
    if (isThemeProductsRowId(row.id)) {
      for (const link of themeLinks(pkg.products)) {
        add({ package_id: row.id, package_name: pkg.label || pkg.name || row.id, category: `${link.section} · ${link.where}`, item_name: link.name, url: link.url })
      }
      continue
    }
    const version = versionForPackageId(row.id)
    if (version && themeRows.has(version.rowId)) continue
    for (const category of pkg.shoppingCategories || []) {
      for (const item of category.items || []) {
        const url = String(item.link || '').trim()
        if (!/^https?:\/\//i.test(url) || item.hidden) continue
        add({ package_id: row.id, package_name: pkg.name || row.id, category: category.category || '', item_name: item.name || '', url })
      }
    }
  }
  return [...links.values()]
}

/** Syncs the link table with the current packages (adds new links, drops removed ones). */
export async function syncLinks() {
  const db = getAdmin()
  const current = await collectLinks()
  const existing = await fetchAll('product_link_checks', (q) => q.select('id, package_id, url'))
  const currentKeys = new Set(current.map((l) => `${l.package_id}::${l.url}`))

  for (let i = 0; i < current.length; i += 500) {
    unwrap(
      await db
        .from('product_link_checks')
        .upsert(current.slice(i, i + 500), { onConflict: 'package_id,url', ignoreDuplicates: false }),
    )
  }
  const stale = existing.filter((row) => !currentKeys.has(`${row.package_id}::${row.url}`)).map((row) => row.id)
  for (let i = 0; i < stale.length; i += 200) {
    unwrap(await db.from('product_link_checks').delete().in('id', stale.slice(i, i + 200)))
  }
  return current.length
}

/**
 * The status to store. An inconclusive check never overturns what we already
 * know: a link confirmed working (automatically or by the admin) stays "ok",
 * and a known break stays "broken". Only a clear result changes the status.
 */
export function nextStatus(row, result) {
  if (result.status !== 'unverified') return result.status
  if (row.status === 'broken') return 'broken'
  if (row.status === 'ok' && row.last_checked_at) return 'ok'
  return 'unverified'
}

function firstFailedAt(row, result, now) {
  if (result.status === 'broken') return row.first_failed_at || now
  // An inconclusive check never clears a known break.
  if (result.status === 'unverified' && row.status === 'broken') return row.first_failed_at
  return null
}

async function activeRun() {
  return unwrap(
    await getAdmin()
      .from('link_check_runs')
      .select('*')
      .is('finished_at', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  )
}

export async function lastFinishedRun() {
  return unwrap(
    await getAdmin()
      .from('link_check_runs')
      .select('*')
      .not('finished_at', 'is', null)
      .order('finished_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  )
}

export async function startRun(trigger) {
  const existing = await activeRun()
  if (existing) return existing
  const total = await syncLinks()
  return unwrap(
    await getAdmin()
      .from('link_check_runs')
      .insert({ trigger, total_links: total })
      .select('*')
      .single(),
  )
}

/**
 * Checks the links of a run that were not checked since it started, within a
 * time budget so it fits one serverless invocation. Call again until done.
 * Each unique URL is fetched once even when several packages share it.
 */
/**
 * Availability details and status changes live in columns added by migration
 * 20261202000000; until it runs, rows are updated without them.
 */
let extraColumns = true
export async function updateCheckRow(db, id, base, extra) {
  if (extraColumns) {
    const { error } = await db.from('product_link_checks').update({ ...base, ...extra }).eq('id', id)
    if (!error) return
    if (!/column|schema cache/i.test(error.message || '')) throw error
    extraColumns = false
  }
  unwrap(await db.from('product_link_checks').update(base).eq('id', id))
}

/** The extra columns for a check result: shipping, variant and when the status changed. */
export function availabilityColumns(row, status, problem, result, now) {
  const d = result.details || {}
  const changed = Boolean(row.last_checked_at) && (row.status !== status || (row.problem || '') !== (problem || ''))
  return {
    shipping_status: d.shipping || null,
    shipping_cost: d.shippingCost || null,
    delivery_estimate: d.delivery || null,
    variant_status: d.variant || null,
    ...(changed ? { status_changed_at: now, previous_problem: row.problem || row.status } : {}),
  }
}

export async function processRun(run, { budgetMs = 45000 } = {}) {
  const db = getAdmin()
  const deadline = Date.now() + budgetMs
  const pending = await fetchAll('product_link_checks', (q) =>
    q.select('*').or(pendingFilter(run)),
  )

  const byUrl = new Map()
  for (const row of pending) {
    if (!byUrl.has(row.url)) byUrl.set(row.url, [])
    byUrl.get(row.url).push(row)
  }
  const urls = [...byUrl.keys()]
  let cursor = 0

  async function worker() {
    while (cursor < urls.length && Date.now() < deadline) {
      const url = urls[cursor]
      cursor += 1
      const result = await checkLink(url)
      const now = new Date().toISOString()
      for (const row of byUrl.get(url)) {
        const failures = result.status === 'broken' ? row.consecutive_failures + 1 : 0
        const status = nextStatus(row, result)
        const problem = status === 'ok' ? '' : result.problem
        await updateCheckRow(
          db,
          row.id,
          {
            status,
            http_status: result.httpStatus,
            problem,
            consecutive_failures: failures,
            first_failed_at: firstFailedAt(row, result, now),
            // A new check clears "handled": a link that is still broken shows up again as open.
            handled_at: null,
            last_checked_at: now,
          },
          availabilityColumns(row, status, problem, result, now),
        )
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker))

  const remaining = urls.length - cursor
  const counts = await linkCounts()
  const patch = {
    checked_links: run.total_links - (await countPending(run)),
    ok_count: counts.ok,
    broken_count: counts.broken,
    unverified_count: counts.unverified,
  }
  if (remaining === 0) patch.finished_at = new Date().toISOString()
  const updated = unwrap(await db.from('link_check_runs').update(patch).eq('id', run.id).select('*').single())
  return { run: updated, remaining }
}

function pendingFilter(run) {
  const since = new Date(run.started_at).toISOString()
  return `last_checked_at.is.null,last_checked_at.lt."${since}"`
}

async function countPending(run) {
  const { count, error } = await getAdmin()
    .from('product_link_checks')
    .select('id', { count: 'exact', head: true })
    .or(pendingFilter(run))
  if (error) throw error
  return count || 0
}

export async function linkCounts() {
  const rows = await fetchAll('product_link_checks', (q) => q.select('status'))
  const counts = { ok: 0, broken: 0, unverified: 0, total: rows.length }
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1
  return counts
}

/** Broken links grouped by URL: one entry per product link, with the packages that use it. */
export function groupLinksByUrl(rows) {
  const groups = new Map()
  for (const row of rows) {
    if (!groups.has(row.url)) groups.set(row.url, { url: row.url, problem: row.problem, items: new Set(), packages: [] })
    const group = groups.get(row.url)
    if (row.item_name) group.items.add(row.item_name)
    group.packages.push(row.package_name)
    if (!group.problem && row.problem) group.problem = row.problem
  }
  return [...groups.values()]
    .map((g) => ({ ...g, items: [...g.items] }))
    .sort((x, y) => y.packages.length - x.packages.length)
}

/** Counts per unique link (a link used by 24 packages counts once); the worst status wins. */
export function uniqueLinkCounts(rows) {
  const rank = { broken: 3, unverified: 2, ok: 1 }
  const byUrl = new Map()
  for (const row of rows) {
    const current = byUrl.get(row.url)
    if (!current || rank[row.status] > rank[current]) byUrl.set(row.url, row.status)
  }
  const counts = { ok: 0, broken: 0, unverified: 0, total: byUrl.size }
  for (const status of byUrl.values()) counts[status] += 1
  return counts
}

/** Products whose status changed during this run, one per link, bought packages first. */
async function changesInRun(run) {
  try {
    const rows = await fetchAll('product_link_checks', (q) =>
      q.select('url, status, problem, previous_problem, item_name, package_name, package_id').gte('status_changed_at', run.started_at),
    )
    const purchases = await purchaseCounts()
    const byUrl = new Map()
    for (const row of rows) {
      const entry = byUrl.get(row.url) || { ...row, packages: [], purchases: 0 }
      entry.packages.push(row.package_name)
      entry.purchases += purchases.get(row.package_id) || 0
      byUrl.set(row.url, entry)
    }
    return [...byUrl.values()].sort((a, b) => b.purchases - a.purchases)
  } catch {
    return []
  }
}

export async function sendLinkReport(run) {
  const alerts = await getSetting('link_alerts').catch(() => ({ email: true }))
  if (alerts?.email === false) return { sent: false, reason: 'email alerts are off' }
  const changes = await changesInRun(run)
  const allRows = await fetchAll('product_link_checks', (q) => q.select('url, status, problem, item_name, package_name'))
  const groups = groupLinksByUrl(allRows.filter((row) => row.status === 'broken'))
  const counts = uniqueLinkCounts(allRows)
  const to = (process.env.ADMIN_EMAIL || '').split(',').map((s) => s.trim()).filter(Boolean)
  if (to.length === 0) return { sent: false, reason: 'ADMIN_EMAIL not set' }

  const cell = 'padding:6px;border-bottom:1px solid #EEE;vertical-align:top;'
  const rows = groups
    .map((group) => {
      const shown = group.packages.slice(0, 3).map(escapeHtml).join('<br>')
      const more = group.packages.length > 3 ? `<br><span style="color:#8A847C;">ועוד ${group.packages.length - 3}</span>` : ''
      return `<tr>
<td style="${cell}">${escapeHtml(group.items.join(' / ') || 'מוצר ללא שם')}</td>
<td style="${cell}"><a href="${escapeHtml(group.url)}">קישור</a></td>
<td style="${cell}">${group.packages.length}</td>
<td style="${cell}font-size:12px;">${shown}${more}</td>
<td style="${cell}">${escapeHtml(group.problem)}</td></tr>`
    })
    .join('')

  const label = (row) => (row.status === 'ok' ? 'תקין שוב' : row.status === 'unverified' ? 'לא ניתן לאמת' : row.problem || 'שבור')
  const changesHtml = changes.length
    ? `<p style="font-size:16px;margin:16px 0 8px;">שינויים מאז הבדיקה הקודמת (${changes.length})</p>
<table width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-collapse:collapse;">
${changes
  .map(
    (c) => `<tr><td style="${cell}">${escapeHtml(c.item_name || 'מוצר')}${c.purchases ? ' <b style="color:#A05A5A;">· נרכש — דחוף</b>' : ''}</td>
<td style="${cell}">${escapeHtml(c.previous_problem || '')} ← <b>${escapeHtml(label(c))}</b></td>
<td style="${cell}font-size:12px;">${c.packages.slice(0, 3).map(escapeHtml).join('<br>')}${c.packages.length > 3 ? `<br>ועוד ${c.packages.length - 3}` : ''}</td>
<td style="${cell}"><a href="${escapeHtml(c.url)}">קישור</a></td></tr>`,
  )
  .join('')}</table>`
    : ''

  const inner = `
<p style="font-size:20px;margin:0 0 12px;">דוח קישורים שבועי</p>
${changesHtml}
<p style="margin:0 0 12px;">נבדקו ${counts.total} קישורים שונים (בשימוש ב-${allRows.length} מקומות בחבילות): ${counts.ok} תקינים, ${counts.broken} שבורים, ${counts.unverified} שלא ניתן היה לאמת.</p>
${
  groups.length
    ? `<table width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-collapse:collapse;">
<tr style="background:#F7F4EF;"><th style="padding:6px;text-align:right;">מוצר</th><th style="padding:6px;text-align:right;">קישור</th><th style="padding:6px;text-align:right;">חבילות</th><th style="padding:6px;text-align:right;">בחבילות</th><th style="padding:6px;text-align:right;">תקלה</th></tr>
${rows}</table>`
    : '<p>לא נמצאו קישורים שבורים השבוע 🎉</p>'
}
${button(`${siteUrl()}/admin?tab=links`, 'לניהול הקישורים')}`

  const result = await sendEmail({
    to,
    subject: changes.length
      ? `${changes.length} מוצרים שינו סטטוס${changes.some((c) => c.purchases) ? ' (כולל בחבילות שנרכשו)' : ''} — Petite Dreams`
      : groups.length
        ? `נמצאו ${groups.length} קישורים שדורשים טיפול — Petite Dreams`
        : 'כל הקישורים תקינים — Petite Dreams',
    html: layout(inner),
    text: `נבדקו ${counts.total} קישורים שונים. שבורים: ${groups.length}. ${siteUrl()}/admin?tab=links`,
    // One report per check run and minute — clicking "send" twice does not send twice.
    idempotencyKey: `link-report:${run.id}:${Math.floor(Date.now() / 60000)}`,
  })
  if (result.sent) {
    unwrap(
      await getAdmin().from('link_check_runs').update({ report_sent_at: new Date().toISOString() }).eq('id', run.id),
    )
  }
  return result
}

/**
 * Replaces a product link in a package (published data, and the draft when
 * there is one) and resets its check status.
 */
// ---------------------------------------------------------------------------
// Watch list: products replaced while temporarily unavailable
// ---------------------------------------------------------------------------

const TEMPORARY = [OUT_OF_STOCK_PROBLEM, VARIANT_PROBLEM, NO_SHIPPING_PROBLEM]

export async function watchedProducts() {
  const list = await getSetting('watched_products').catch(() => [])
  return Array.isArray(list) ? list : []
}

async function saveWatched(list) {
  await setSetting('watched_products', list.slice(0, 300))
}

/** Keeps following a product that was replaced because it was out of stock / not shipping. */
async function watchReplaced(check, newUrl, packageNames) {
  if (check.status !== 'broken' || !TEMPORARY.includes(check.problem)) return
  const list = (await watchedProducts()).filter((w) => w.url !== check.url)
  // The original picture, to bring it back with the product.
  let image = ''
  const row = unwrap(await getAdmin().from('app_packages').select('data').eq('id', check.package_id).maybeSingle())
  mapRowItems(check.package_id, row?.data, (item) => {
    if (!image && String(item?.link || '').trim() === check.url) image = String(item.image || '')
    return item
  })
  list.unshift({
    url: check.url,
    name: check.item_name || '',
    image,
    reason: check.problem,
    replacedBy: newUrl,
    packages: packageNames,
    since: new Date().toISOString(),
    status: 'watching',
    lastCheckedAt: null,
  })
  await saveWatched(list)
}

/** Rechecks the watched products; those available again are flagged for the admin (never restored automatically). */
export async function checkWatchedProducts({ budgetMs = 30000 } = {}) {
  const deadline = Date.now() + budgetMs
  const list = await watchedProducts()
  let changed = false
  for (const item of list) {
    if (item.status !== 'watching' || Date.now() > deadline) continue
    const result = await checkLink(item.url, { delay: 800 })
    item.lastCheckedAt = new Date().toISOString()
    item.lastProblem = result.problem || ''
    if (result.status === 'ok') {
      item.status = 'available'
      item.availableAt = item.lastCheckedAt
    }
    changed = true
  }
  if (changed) await saveWatched(list)
  return list
}

/** Brings a watched product back instead of its replacement, in every package that uses the replacement. */
export async function restoreWatched(url) {
  const list = await watchedProducts()
  const item = list.find((w) => w.url === url)
  if (!item) throw new Error('המוצר לא נמצא ברשימת המעקב')
  const rows = unwrap(await getAdmin().from('product_link_checks').select('id').eq('url', item.replacedBy).limit(1))
  if (!rows.length) throw new Error('המוצר החלופי כבר לא מופיע בחבילות — אין מה להחזיר')
  const result = await replaceLinkInPackage(rows[0].id, item.url, { everywhere: true, watch: false, image: item.image || '' })
  await saveWatched(list.filter((w) => w.url !== url))
  return result
}

export async function unwatch(url) {
  await saveWatched((await watchedProducts()).filter((w) => w.url !== url))
}

export async function replaceLinkInPackage(checkId, newUrl, { everywhere = false, image = '', watch = true } = {}) {
  const db = getAdmin()
  const check = unwrap(await db.from('product_link_checks').select('*').eq('id', checkId).single())
  // The same product link is usually shared by many packages — fix them all in one go.
  const rows = everywhere
    ? unwrap(await db.from('product_link_checks').select('*').eq('url', check.url))
    : [check]
  if (watch) await watchReplaced(check, newUrl, [...new Set(rows.map((r) => r.package_name))]).catch(() => undefined)
  const result = await checkLink(newUrl, { delay: 1000 })
  const now = new Date().toISOString()
  // The replacement link gets its own affiliate link (when the account is connected).
  const [affiliate] = await convertLinks([newUrl]).catch(() => [null])
  // The replacement keeps the image chosen from its gallery (stored by the site).
  const reconvert = (item) => {
    if (String(item?.link || '').trim() !== newUrl) return item
    const withImage = image ? { ...item, image } : item
    return needsAffiliate(withImage) ? withAffiliate(withImage, affiliate) : withImage
  }

  const swap = (pkg) => {
    if (!pkg) return pkg
    let changed = 0
    const shoppingCategories = (pkg.shoppingCategories || []).map((category) => ({
      ...category,
      items: (category.items || []).map((item) => {
        if (String(item.link || '').trim() !== check.url) return item
        changed += 1
        return { ...item, link: newUrl }
      }),
    }))
    return changed ? { ...pkg, shoppingCategories } : pkg
  }

  for (const row of rows) {
    const pkgRow = unwrap(await db.from('app_packages').select('*').eq('id', row.package_id).single())
    // A theme list: the link is fixed in the main list and every version that uses it.
    const swapped = isThemeProductsRowId(row.package_id)
      ? { ...pkgRow.data, products: swapThemeLink(pkgRow.data?.products, check.url, newUrl)[0] }
      : swap(pkgRow.data)
    const data = mapRowItems(row.package_id, swapped, reconvert)
    await logChange(null, { entityId: row.package_id, action: 'link_replaced', summary: `${row.item_name || 'מוצר'}: ${check.url} → ${newUrl}`, before: pkgRow.data, after: data })
    unwrap(
      await db
        .from('app_packages')
        .update({ data, draft: isThemeProductsRowId(row.package_id) ? pkgRow.draft : swap(pkgRow.draft), updated_at: now })
        .eq('id', row.package_id),
    )

    unwrap(await db.from('product_link_checks').delete().eq('id', row.id))
    unwrap(
      await db.from('product_link_checks').upsert(
        {
          package_id: row.package_id,
          package_name: row.package_name,
          category: row.category,
          item_name: row.item_name,
          url: newUrl,
          status: result.status,
          http_status: result.httpStatus,
          problem: result.problem,
          last_checked_at: now,
        },
        { onConflict: 'package_id,url' },
      ),
    )
  }
  return { ...result, replaced: rows.length }
}
