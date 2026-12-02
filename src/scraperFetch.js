const SCRAPINGBEE_URL = 'https://app.scrapingbee.com/api/v1/'
const SCRAPE_TIMEOUT_MS = 30000

const BLOCK_MARKERS = /_____tmd_____|captchaRecaptcha|unusual traffic|哎哟喂,被挤爆啦/i
// Generic bot-wall wording: only meaningful on a short page (a real product page may mention it).
const SHORT_PAGE_BLOCK_MARKERS = /cf-challenge|Attention Required!|Access Denied|Pardon Our Interruption/i

/**
 * A captcha / bot-protection page instead of the real one. A short page counts as
 * blocked only when it has no real <title> either — small, legitimate product
 * pages (non-AliExpress stores) must not be reported as "cannot verify".
 */
export function isBlockedHtml(html) {
  if (!html || html.length < 1500) return true
  // A real product title means the real page came back.
  if (/property=["']og:title["']\s+content=["']\s*[^"'\s]/i.test(html) && !/_____tmd_____/.test(html)) return false
  if (BLOCK_MARKERS.test(html)) return true
  if (html.length < 30000 && SHORT_PAGE_BLOCK_MARKERS.test(html)) return true
  if (html.length < 8000 && !/<title[^>]*>\s*[^<\s][^<]*<\/title>/i.test(html)) return true
  return false
}

/** Readable reason for a failed scrape (shown to the admin next to "לא ניתן לאמת"). */
function reasonForStatus(status, body = '') {
  if (status === 401) return /credit/i.test(body) ? 'נגמרו הקרדיטים בשירות הסריקה' : 'מפתח שירות הסריקה אינו תקין'
  if (status === 402) return 'נגמרו הקרדיטים בשירות הסריקה'
  if (status === 403 && /credit|api.?key|subscription/i.test(body)) return 'נגמרו הקרדיטים בשירות הסריקה'
  if (status === 404 || status === 410) return `הדף לא קיים אצל הספק (${status})`
  if (status === 403) return 'גם דרך שירות הסריקה האתר חסם את הבדיקה'
  if (status === 429) return 'שירות הסריקה עמוס, נסו שוב מאוחר יותר'
  if (status >= 500) return 'שירות הסריקה לא הצליח לטעון את הדף (תקלה זמנית)'
  return `שירות הסריקה החזיר שגיאה ${status}`
}

/** Key or credit problems: retrying (or stealth mode) will not help. */
const isAccountProblem = (status, reason) => status === 401 || status === 402 || /קרדיטים/.test(reason)

/**
 * AliExpress decides stock, shipping and prices by the visitor's region: ask as a
 * shopper in Israel, so "can't be shipped to Israel" is seen like a customer sees it.
 */
export const ALIEXPRESS_ISRAEL_COOKIE = 'aep_usuc_f=site%3Dglo%26c_tp%3DUSD%26region%3DIL%26b_locale%3Den_US'
const isAliexpress = (url) => /aliexpress\./i.test(String(url || ''))

const MODES = {
  // Cheap first try: residential proxy, no browser.
  premium: { premium_proxy: 'true', render_js: 'false', country_code: 'us' },
  // Strong bot protection (AliExpress shows a captcha to plain proxies): stealth browser.
  stealth: { stealth_proxy: 'true', render_js: 'true', country_code: 'us' },
  // Last resort for the admin's manual re-check: an Israeli stealth browser that waits for the page.
  'stealth-il': { stealth_proxy: 'true', render_js: 'true', country_code: 'il', wait: '2500' },
}

async function scrapeOnce(apiKey, pageUrl, mode) {
  const proxyUrl = new URL(SCRAPINGBEE_URL)
  proxyUrl.searchParams.set('api_key', apiKey)
  proxyUrl.searchParams.set('url', pageUrl)
  for (const [key, value] of Object.entries(MODES[mode])) proxyUrl.searchParams.set(key, value)
  if (isAliexpress(pageUrl)) proxyUrl.searchParams.set('cookies', ALIEXPRESS_ISRAEL_COOKIE)
  const response = await fetch(proxyUrl, { redirect: 'follow', signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS) })
  const body = await response.text()
  // ScrapingBee passes the store's own 404/410 through: the page is really gone.
  const initial = Number(response.headers.get('spb-initial-status-code')) || null
  const targetStatus = response.status === 404 || response.status === 410 ? response.status : initial === 404 || initial === 410 ? initial : null
  if (targetStatus) return { html: null, reason: reasonForStatus(targetStatus), status: response.status, targetStatus }
  if (!response.ok) return { html: null, reason: reasonForStatus(response.status, body), status: response.status }
  if (isBlockedHtml(body)) return { html: null, reason: 'גם שירות הסריקה קיבל דף חסימה', status: response.status }
  return { html: body, reason: '', status: response.status }
}

/**
 * Fetches a page through ScrapingBee: a premium proxy first, then stealth mode if
 * the page comes back blocked. Never hangs: each attempt has a time limit.
 * Returns the HTML (or null) and, when it failed, why.
 */
export async function scrapePage(pageUrl, { allowStealth = true, thorough = false, deadline = Infinity, modes: onlyModes } = {}) {
  const apiKey = process.env.SCRAPINGBEE_API_KEY
  if (!apiKey) return { html: null, reason: 'שירות הסריקה (ScrapingBee) לא מוגדר בשרת', attempts: [] }

  const modes = onlyModes || (!allowStealth ? ['premium'] : thorough ? ['premium', 'stealth', 'stealth-il'] : ['premium', 'stealth'])
  const attempts = []
  for (const mode of modes) {
    for (let tryNo = 0; tryNo < 2; tryNo += 1) {
      // Stay inside the serverless time limit: skip attempts that could not finish.
      if (Date.now() + SCRAPE_TIMEOUT_MS > deadline) {
        attempts.push({ mode, status: null, reason: 'דילגנו — נגמר זמן הבדיקה' })
        break
      }
      try {
        const result = await scrapeOnce(apiKey, pageUrl, mode)
        attempts.push({ mode, status: result.status, reason: result.reason })
        if (result.html) return { html: result.html, reason: '', attempts }
        // The store says the page does not exist: no point retrying.
        if (result.targetStatus) return { html: null, reason: result.reason, attempts, targetStatus: result.targetStatus }
        // Key or credit problems will not get better in stealth mode.
        if (isAccountProblem(result.status, result.reason)) return { html: null, reason: result.reason, attempts }
        // Too many parallel requests: wait a moment and try the same mode once more.
        if (result.status === 429 && tryNo === 0) {
          await new Promise((resolve) => setTimeout(resolve, 3000))
          continue
        }
      } catch (err) {
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
        attempts.push({ mode, status: null, reason: timedOut ? 'פג הזמן' : 'שגיאת חיבור' })
      }
      break
    }
  }
  return { html: null, reason: attempts[attempts.length - 1]?.reason || 'שירות הסריקה לא הצליח', attempts }
}

/** Backwards-compatible: HTML or null. */
export async function fetchHtmlViaScrapingBee(pageUrl) {
  return (await scrapePage(pageUrl)).html
}

/**
 * ScrapingBee account status from its usage endpoint (does not use credits).
 * state: ok | no_credits | invalid_key | not_configured | unreachable
 */
export async function getScrapingUsage() {
  const apiKey = process.env.SCRAPINGBEE_API_KEY
  if (!apiKey) return { state: 'not_configured' }
  try {
    const url = new URL('https://app.scrapingbee.com/api/v1/usage')
    url.searchParams.set('api_key', apiKey)
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
    if (response.status === 401 || response.status === 403) return { state: 'invalid_key' }
    if (!response.ok) return { state: 'unreachable', status: response.status }
    const usage = await response.json()
    const max = Number(usage.max_api_credit) || 0
    const used = Number(usage.used_api_credit) || 0
    const remaining = Math.max(0, max - used)
    return {
      state: remaining > 0 ? 'ok' : 'no_credits',
      remaining,
      max,
      renewalDate: usage.renewal_subscription_date || null,
      concurrency: Number(usage.max_concurrency) || null,
    }
  } catch {
    return { state: 'unreachable' }
  }
}
