import { lightingMissing } from '../lib/lightingValidation.js'
import { listProductReports, markProductReport } from '../lib/productReports.js'
import { enqueueStudioJobs, studioQueue, cancelStudioJob, runStudioJob } from '../lib/studioQueue.js'
import { recommendationReport } from '../lib/studioReport.js'
import { withStudioUsage, studioUsageReport } from '../lib/studioUsage.js'
import { scout, suggestNames } from '../lib/studioScout.js'
import { readBuilder, writeBuilder, studioPreferences, builderHistory } from '../lib/designBuilder.js'
import { addStudioItem, deleteFolder, deleteStudioItem, importRaindropCsv, saveFolder, studioState, updateStudioItem } from '../lib/studio.js'
import { purchaseCounts } from '../lib/purchases.js'
import { DEFAULT_PROMPTS, generateDesignVariant, getAiSettings, saveAiSettings } from '../lib/aiDesign.js'
import { isAllowedOrigin } from '../lib/origins.js'
import { withoutTestOrders } from '../lib/testOrders.js'
import { logChange } from '../lib/changeLog.js'
import { affiliateStatus, convertLinks } from '../lib/affiliate/index.js'
import { aliexpressConfigured, listAliexpressOrders } from '../lib/affiliate/aliexpress.js'
import { convertAllStoredLinks } from '../lib/affiliate/apply.js'
import { inspectProducts, productGallery, storeProductImage } from '../lib/productInfo.js'
import { cleanProductImage } from '../lib/productImageClean.js'
import { productVariants, variantAffiliateLink, suggestProductTags } from '../lib/productVariants.js'
import { processProductImage, pickBestImage } from '../lib/productImageProcess.js'
import { prepareStudioItems, prepareStudioItem } from '../lib/studioPrepare.js'
import { controlCuration, decideProposal, pilotCuration, publicViewLive, readCuration, tickCuration } from '../lib/curation.js'
import { designDirections, topicSuggestions } from '../lib/curationTopics.js'
import { findProducts } from '../lib/productSearch.js'
import { classifyThemeImages } from '../lib/gemini.js'
import { suggestStyleChange } from '../lib/aiStyle.js'
import { codeAgentConfigured, codeAgentStep, codeChangeStatus, discardCodeChange, publishCodeChange, undoCodeChange } from '../lib/codeAgent.js'
import { askPackagesAgent, packagesContext } from '../lib/packagesAgent.js'
import { versionForPackageId } from '../lib/themeProducts.js'
import { cornersState, openCorners, saveCorners } from '../lib/guides/corners.js'
import { Router } from 'express'
import { requireAdmin } from '../lib/auth.js'
import { getScrapingUsage, isBlockedHtml, scrapePage } from '../scraperFetch.js'
import { fetchAll, getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { HttpError, isEmail, optionalNumber, parseDateRange, requireString, route } from '../lib/http.js'
import { normalizeCode, orderRef, slugify, randomCode } from '../lib/codes.js'
import { toCsv, sendCsv } from '../lib/csv.js'
import { DEFAULT_SETTINGS, MAX_VOUCHER_PACKAGES, getSetting, setSetting } from '../lib/settings.js'
import {
  emailConfigured,
  brandLayout,
  orderConfirmationEmail,
  sendEmail,
  siteContacts,
  siteUrl,
  voucherBuyerEmail,
  voucherCardHtml,
  voucherRecipientEmail,
} from '../lib/email.js'
import { computeStats, studioVoucherIds } from '../lib/stats.js'
import { revertVoucher } from './checkout.js'
import { buyerView, deliverVoucher, isStudioGift, issueStudioGift } from './vouchers.js'
import {
  lastFinishedRun,
  linkCounts,
  processRun,
  replaceLinkInPackage,
  sendLinkReport,
  startRun,
  checkLink,
  nextStatus,
  updateCheckRow,
  availabilityColumns,
  watchedProducts,
  checkWatchedProducts,
  restoreWatched,
  unwatch,
} from '../lib/linkCheck.js'
import { autoFixBrokenLinks, matchToVisualization, suggestReplacements } from '../lib/linkSuggest.js'
import { attributeOrders } from '../lib/affiliate/attribution.js'
import { repairImages } from '../lib/imagesRepair.js'
import { checkGemini, modelCandidates } from '../lib/geminiModels.js'
import { busyTimes, connectUrl, connectionStatus, disconnect } from '../lib/googleCalendar.js'
import { availableSlots, getConsultSettings, saveConsultSettings } from '../lib/consult.js'


const THEME_KEY_RE = /^(boy|girl|unisex):(0-2|3-5|6-10|11-17):[a-z0-9-]{1,60}$/
const MAPPING_STATUSES = new Set(['match', 'rename', 'images', 'none', 'extra'])
const SCALE_ID_RE = /^[a-z0-9-]{1,60}$/

function cleanThemeColorScales(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Invalid themeColorScales')
  const out = {}
  for (const [key, ids] of Object.entries(value)) {
    if (!THEME_KEY_RE.test(key)) throw new HttpError(400, `Invalid theme key ${key}`)
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 6 || !ids.every((id) => typeof id === 'string' && SCALE_ID_RE.test(id))) {
      throw new HttpError(400, 'לכל נושא צריך לבחור בין סקלה אחת לשש סקלות צבעים')
    }
    out[key] = [...new Set(ids)]
  }
  return out
}

function cleanMappingEntry(entry) {
  const count = (v) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= 0 ? Math.min(100000, Math.round(n)) : 0
  }
  const status = MAPPING_STATUSES.has(entry?.status) ? entry.status : 'none'
  const out = {
    bookmarkName: requireString(entry?.bookmarkName, 'bookmarkName', { max: 200, optional: true }),
    status,
    aliexpressItems: count(entry?.aliexpressItems),
    otherItems: count(entry?.otherItems),
    files: count(entry?.files),
    note: requireString(entry?.note, 'note', { max: 1000, optional: true }),
  }
  if (Array.isArray(entry?.suggestedColorScales)) {
    out.suggestedColorScales = entry.suggestedColorScales.filter((id) => typeof id === 'string' && SCALE_ID_RE.test(id)).slice(0, 6)
  }
  return out
}

function cleanPackageMapping(value) {
  if (!value || typeof value !== 'object') throw new HttpError(400, 'Invalid packageMapping')
  const themes = {}
  for (const [key, entry] of Object.entries(value.themes ?? {})) {
    if (!THEME_KEY_RE.test(key)) throw new HttpError(400, `Invalid theme key ${key}`)
    themes[key] = cleanMappingEntry(entry)
  }
  const extras = (Array.isArray(value.extras) ? value.extras : []).slice(0, 200).map((entry) => ({
    ...cleanMappingEntry(entry),
    gender: ['boy', 'girl', 'unisex'].includes(entry?.gender) ? entry.gender : 'unisex',
    ageGroup: ['0-2', '3-5', '6-10', '11-17'].includes(entry?.ageGroup) ? entry.ageGroup : '0-2',
  }))
  return { themes, extras }
}

const router = Router()
router.use(requireAdmin)
router.get('/studio/scout-report',route(async(_req,res)=>{
  const [studio,builder,report]=await Promise.all([studioState(),readBuilder(getAdmin()),getSetting('studio_scout_report')])
  res.set('Cache-Control','no-store').json({report:recommendationReport(studio.items,builder.workspace?.reviews),lastBackgroundReport:report?.at||null})
}))
router.post('/studio/validate-lighting',route(async(req,res)=>{
  const products=req.body?.products
  if(!Array.isArray(products)||products.length>30||products.some(p=>p?.category!=='מנורה'))throw new HttpError(400,'נתוני תאורה לא תקינים')
  const missing=products.flatMap(p=>lightingMissing(p))
  if(missing.length)throw new HttpError(409,'נדרש אימות תאורה: '+[...new Set(missing)].join(', '))
  res.json({ok:true})
}))
router.get('/studio/queue',route(async(_req,res)=>{res.set('Cache-Control','no-store').json({jobs:await studioQueue(getAdmin()),estimatedUsd:(await getAiSettings()).costPerImage})}))
router.post('/studio/queue',route(async(req,res)=>{res.json({jobs:await enqueueStudioJobs(getAdmin(),req.body,(await getAiSettings()).costPerImage)})}))
router.post('/studio/queue/:id/cancel',route(async(req,res)=>{res.json(await cancelStudioJob(getAdmin(),req.params.id))}))
router.post('/studio/queue/run',route(async(_req,res)=>{
  const estimate=(await getAiSettings()).costPerImage
  res.json(await runStudioJob(getAdmin(),{estimate,produce:job=>withStudioUsage(getAdmin(),job.kind,job.estimatedUsd,()=>generateDesignVariant(job.input,{siteOrigin:'https://petite-dreams.com',isAllowedOrigin}))}))
}))
router.get('/studio/usage',route(async(_req,res)=>{res.set('Cache-Control','no-store').json(await studioUsageReport(getAdmin()))}))
router.post('/studio/scout', route(async (req, res) => { res.json(await withStudioUsage(getAdmin(),req.body?.catalog?'catalog':'search',null,()=>scout(req.body))) }))
/** Image engines this key can use, for the Studio's engine comparison (best known first). */
router.get('/studio/engines', route(async (_req, res) => {
  const settings = await getAiSettings()
  res.json({ engines: (await modelCandidates('image')).slice(0, 6), costPerImage: settings.costPerImage })
}))
router.post('/studio/aliexpress-search', route(async (req, res) => {
  if (!aliexpressConfigured()) throw new HttpError(503, 'חיפוש מוצרים חדשים ב־AliExpress יופעל אחרי חיבור מפתחות ה־API של תוכנית השותפים (ALIEXPRESS_APP_KEY, ALIEXPRESS_APP_SECRET, ALIEXPRESS_TRACKING_ID)')
  const keywords = String(req.body?.keywords || '').trim()
  if (!keywords) throw new HttpError(400, 'יש לכתוב מה מחפשים')
  try {
    // AD-05: every word counts (material, hanging, motif). What was not understood or only partly matches is said openly.
    const { products: all, searched, unknown } = await findProducts(keywords, { minRating: Number(req.body?.minRating) || 0 })
    const products = all.slice(0, 20)
    const notes = [
      !products.length && `לא נמצאו תוצאות רלוונטיות ל״${keywords}״. אפשר לנסות ניסוח אחר או להדביק קישור.`,
      products[0]?.partial && `לא נמצא מוצר שמתאים לכל הבקשה. אלה ההתאמות הקרובות, בכל אחת חסר מאפיין אחד.`,
      unknown.length && `מילים שלא הובנו ולא נכללו בחיפוש: ${unknown.join(', ')}.`,
    ].filter(Boolean)
    res.json({ products, searched, note: notes.join(' ') })
  } catch (e) {
    throw new HttpError(502, 'AliExpress לא החזיר תוצאות: ' + String(e?.message || '').slice(0, 120))
  }
}))
// The studio's own work in the background: status, control, decisions on collections, and suggestions for a chosen world.
router.get('/studio/curation', route(async (_req, res) => { res.set('Cache-Control', 'no-store').json(await publicViewLive(await readCuration())) }))
router.post('/studio/curation/pilot', route(async (req,res)=>{res.json(await pilotCuration(req.body||{}))}))
router.post('/studio/curation/run', route(async (_req, res) => { const tick = await tickCuration({ budgetMs: 70000 }); res.json({ ...(await publicViewLive(await readCuration())), tick }) }))
router.post('/studio/curation/proposals/:id', route(async (req, res) => { res.json(await publicViewLive(await decideProposal(req.params.id, req.body || {}))) }))
router.post('/studio/curation/:action', route(async (req, res) => { res.json(await publicViewLive(await controlCuration(req.params.action, req.body || {}))) }))
router.get('/studio/directions', route(async (req, res) => {
  const q = (k) => String(req.query[k] || '').slice(0, 80)
  const topics = topicSuggestions({ world: q('world'), age: q('age'), gender: q('gender') }).slice(0, 40)
  const directions = designDirections({ world: q('world'), topic: q('topic'), age: q('age'), gender: q('gender') })
  res.json({ topics, directions, directionsTopic: directions[0]?.topic || q('topic') })
}))
router.post('/studio/names', route(async (req, res) => { res.json(await withStudioUsage(getAdmin(),'names',null,()=>suggestNames(req.body))) }))
router.get("/studio/builder", route(async (_req, res) => {
  res.set("Cache-Control", "no-store").json(await readBuilder(getAdmin()))
}))
router.get('/studio/history',route(async(_req,res)=>{
  res.set('Cache-Control','no-store').json({entries:await builderHistory(getAdmin())})
}))
router.put("/studio/builder", route(async (req, res) => {
  res.json(await writeBuilder(getAdmin(), req.body))
}))

const round2 = (v) => Math.round(v * 100) / 100
const referralUrl = (slug) => `${siteUrl()}/?ref=${encodeURIComponent(slug)}`
const isoOrNull = (value, field) => {
  if (value === undefined || value === null || value === '') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `Invalid ${field}`)
  return date.toISOString()
}

function couponFields(body, { partial = false } = {}) {
  const fields = {}
  if (!partial || body.code !== undefined) {
    const code = normalizeCode(body.code)
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new HttpError(400, 'קוד קופון: 3–30 אותיות באנגלית, ספרות, מקף או קו תחתון')
    fields.code = code
  }
  if (!partial || body.discountPercent !== undefined) {
    fields.discount_percent = optionalNumber(body.discountPercent, 'discountPercent', { min: 0.01, max: 100 })
    if (fields.discount_percent === null) throw new HttpError(400, 'Missing discountPercent')
  }
  if (body.validFrom !== undefined) fields.valid_from = isoOrNull(body.validFrom, 'validFrom')
  if (body.validUntil !== undefined) fields.valid_until = isoOrNull(body.validUntil, 'validUntil')
  if (body.maxUses !== undefined) {
    const max = optionalNumber(body.maxUses, 'maxUses', { min: 1, max: 1000000 })
    fields.max_uses = max === null ? null : Math.round(max)
  }
  if (body.active !== undefined) fields.active = Boolean(body.active)
  if (body.description !== undefined) fields.description = requireString(body.description, 'description', { max: 300, optional: true })
  return fields
}

function couponError(err) {
  if (err?.code === '23505') return new HttpError(409, 'קוד הקופון כבר קיים')
  return err
}

// ---------------------------------------------------------------------------
// Influencers
// ---------------------------------------------------------------------------

function summarizeInfluencerOrders(orders) {
  const paid = orders.filter((o) => o.status === 'paid')
  const commission = round2(paid.reduce((s, o) => s + Number(o.commission_amount), 0))
  const commissionPaid = round2(
    paid.filter((o) => o.commission_paid_at).reduce((s, o) => s + Number(o.commission_amount), 0),
  )
  return {
    orders: orders.length,
    paidOrders: paid.length,
    cancelledOrders: orders.length - paid.length,
    sales: round2(paid.reduce((s, o) => s + Number(o.total), 0)),
    viaCoupon: paid.filter((o) => o.attribution === 'coupon').length,
    viaLink: paid.filter((o) => o.attribution === 'link').length,
    commission,
    commissionPaid,
    commissionDue: round2(commission - commissionPaid),
  }
}

router.get(
  '/influencers',
  route(async (_req, res) => {
    const influencers = await fetchAll('influencers', (q) => q.select('*').order('created_at', { ascending: false }))
    const coupons = await fetchAll('coupons', (q) => q.select('*').not('influencer_id', 'is', null))
    const orders = await withoutTestOrders(
      await fetchAll('orders', (q) =>
        q
          .select('id, influencer_id, status, total, attribution, commission_amount, commission_paid_at')
          .not('influencer_id', 'is', null),
      ),
    )
    const visits = await fetchAll('referral_visits', (q) => q.select('influencer_id'))

    res.json({
      influencers: influencers.map((inf) => ({
        ...inf,
        referralUrl: referralUrl(inf.referral_slug),
        coupons: coupons.filter((c) => c.influencer_id === inf.id),
        linkVisits: visits.filter((v) => v.influencer_id === inf.id).length,
        stats: summarizeInfluencerOrders(orders.filter((o) => o.influencer_id === inf.id)),
      })),
    })
  }),
)

router.post(
  '/influencers',
  route(async (req, res) => {
    const body = req.body || {}
    const name = requireString(body.name, 'name', { max: 120 })
    const email = requireString(body.email, 'email', { max: 200, optional: true })
    if (email && !isEmail(email)) throw new HttpError(400, 'כתובת מייל לא תקינה')
    const commission = optionalNumber(body.commissionPercent, 'commissionPercent', { min: 0, max: 100 }) ?? 0
    const slug = slugify(body.referralSlug) || slugify(body.couponCode) || `inf-${randomCode(6).toLowerCase()}`

    const db = getAdmin()
    const { data: influencer, error } = await db
      .from('influencers')
      .insert({
        name,
        email: email.toLowerCase(),
        phone: requireString(body.phone, 'phone', { max: 30, optional: true }),
        instagram: requireString(body.instagram, 'instagram', { max: 120, optional: true }),
        notes: requireString(body.notes, 'notes', { max: 1000, optional: true }),
        referral_slug: slug,
        commission_percent: commission,
        active: body.active !== false,
      })
      .select('*')
      .single()
    if (error?.code === '23505') throw new HttpError(409, 'כתובת קישור ההפניה כבר בשימוש')
    if (error) throw error

    if (body.couponCode) {
      const { error: couponErr } = await db
        .from('coupons')
        .insert({ ...couponFields(body), influencer_id: influencer.id })
      if (couponErr) {
        await db.from('influencers').delete().eq('id', influencer.id)
        throw couponError(couponErr)
      }
    }
    res.status(201).json({ influencer: { ...influencer, referralUrl: referralUrl(slug) } })
  }),
)

router.patch(
  '/influencers/:id',
  route(async (req, res) => {
    const body = req.body || {}
    const fields = { updated_at: new Date().toISOString() }
    if (body.name !== undefined) fields.name = requireString(body.name, 'name', { max: 120 })
    if (body.email !== undefined) {
      const email = requireString(body.email, 'email', { max: 200, optional: true })
      if (email && !isEmail(email)) throw new HttpError(400, 'כתובת מייל לא תקינה')
      fields.email = email.toLowerCase()
    }
    for (const key of ['phone', 'instagram', 'notes']) {
      if (body[key] !== undefined) fields[key] = requireString(body[key], key, { max: key === 'notes' ? 1000 : 120, optional: true })
    }
    if (body.commissionPercent !== undefined) {
      fields.commission_percent = optionalNumber(body.commissionPercent, 'commissionPercent', { min: 0, max: 100 }) ?? 0
    }
    if (body.referralSlug !== undefined) {
      const slug = slugify(body.referralSlug)
      if (!slug) throw new HttpError(400, 'Invalid referralSlug')
      fields.referral_slug = slug
    }
    if (body.active !== undefined) fields.active = Boolean(body.active)

    const { data, error } = await getAdmin().from('influencers').update(fields).eq('id', req.params.id).select('*').single()
    if (error?.code === '23505') throw new HttpError(409, 'כתובת קישור ההפניה כבר בשימוש')
    if (error) throw error
    res.json({ influencer: data })
  }),
)

router.post(
  '/influencers/:id/mark-paid',
  route(async (req, res) => {
    const upTo = isoOrNull(req.body?.upTo, 'upTo') || new Date().toISOString()
    const updated = unwrap(
      await getAdmin()
        .from('orders')
        .update({ commission_paid_at: new Date().toISOString() })
        .eq('influencer_id', req.params.id)
        .eq('status', 'paid')
        .is('commission_paid_at', null)
        .lte('created_at', upTo)
        .select('id, commission_amount'),
    )
    res.json({
      ordersMarked: updated.length,
      amount: round2(updated.reduce((s, o) => s + Number(o.commission_amount), 0)),
    })
  }),
)

/** Monthly influencer report (Excel-compatible CSV). ?month=YYYY-MM, optional ?influencerId= */
router.get(
  '/influencers/report.csv',
  route(async (req, res) => {
    const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : new Date().toISOString().slice(0, 7)
    const from = new Date(`${month}-01T00:00:00.000Z`)
    const to = new Date(from)
    to.setUTCMonth(to.getUTCMonth() + 1)

    const allOrders = await fetchAll('orders', (q) => {
      let query = q
        .select('*, influencer:influencers(name, referral_slug)')
        .not('influencer_id', 'is', null)
        .gte('created_at', from.toISOString())
        .lt('created_at', to.toISOString())
        .order('created_at')
      if (req.query.influencerId) query = query.eq('influencer_id', req.query.influencerId)
      return query
    })
    const orders = await withoutTestOrders(allOrders)

    const statusLabel = { paid: 'שולם', cancelled: 'בוטל', refunded: 'הוחזר', pending: 'ממתין' }
    const csv = toCsv(
      [
        { label: 'משפיענית', value: (o) => o.influencer?.name || '' },
        { label: 'מספר הזמנה', value: (o) => orderRef(o.order_number) },
        { label: 'תאריך', value: (o) => o.created_at.slice(0, 10) },
        { label: 'לקוח', key: 'email' },
        { label: 'מקור', value: (o) => (o.attribution === 'coupon' ? `קופון ${o.coupon_code}` : 'קישור הפניה') },
        { label: 'סטטוס', value: (o) => statusLabel[o.status] || o.status },
        { label: 'סכום ששולם', key: 'total' },
        { label: 'אחוז עמלה', key: 'commission_percent' },
        { label: 'עמלה', value: (o) => (o.status === 'paid' ? o.commission_amount : 0) },
        { label: 'עמלה שולמה', value: (o) => (o.commission_paid_at ? o.commission_paid_at.slice(0, 10) : '') },
      ],
      orders,
    )
    sendCsv(res, `influencers-${month}.csv`, csv)
  }),
)

// ---------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------

router.get(
  '/coupons',
  route(async (_req, res) => {
    const coupons = await fetchAll('coupons', (q) =>
      q.select('*, influencer:influencers(id, name)').order('created_at', { ascending: false }),
    )
    const orders = await withoutTestOrders(
      await fetchAll('orders', (q) => q.select('id, coupon_id, status, total, discount_total').not('coupon_id', 'is', null)),
    )
    res.json({
      coupons: coupons.map((coupon) => {
        const mine = orders.filter((o) => o.coupon_id === coupon.id)
        const paid = mine.filter((o) => o.status === 'paid')
        return {
          ...coupon,
          uses: paid.length,
          sales: round2(paid.reduce((s, o) => s + Number(o.total), 0)),
          discountGiven: round2(paid.reduce((s, o) => s + Number(o.discount_total), 0)),
        }
      }),
    })
  }),
)

router.post(
  '/coupons',
  route(async (req, res) => {
    const fields = couponFields(req.body || {})
    if (req.body?.influencerId) fields.influencer_id = req.body.influencerId
    const { data, error } = await getAdmin().from('coupons').insert(fields).select('*').single()
    if (error) throw couponError(error)
    res.status(201).json({ coupon: data })
  }),
)

router.patch(
  '/coupons/:id',
  route(async (req, res) => {
    const fields = { ...couponFields(req.body || {}, { partial: true }), updated_at: new Date().toISOString() }
    const { data, error } = await getAdmin().from('coupons').update(fields).eq('id', req.params.id).select('*').single()
    if (error) throw couponError(error)
    res.json({ coupon: data })
  }),
)

// ---------------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------------

async function loadOrders(query) {
  const { from, to } = parseDateRange(query, 365)
  const orders = await fetchAll('orders', (q) => {
    let builder = q
      .select('*, influencer:influencers(name)')
      .gte('created_at', from.toISOString())
      .lt('created_at', to.toISOString())
      .order('created_at', { ascending: false })
    if (query.influencerId) builder = builder.eq('influencer_id', query.influencerId)
    if (query.couponId) builder = builder.eq('coupon_id', query.couponId)
    if (query.kind) builder = builder.eq('kind', query.kind)
    if (query.status) builder = builder.eq('status', query.status)
    return builder
  })
  const ids = orders.map((o) => o.id)
  const items = []
  for (let i = 0; i < ids.length; i += 200) {
    items.push(...(await fetchAll('order_items', (q) => q.select('*').in('order_id', ids.slice(i, i + 200)))))
  }
  // Older orders (before the name field) show the account's name — never just the email.
  const isEmail = (v) => /@/.test(String(v || ''))
  const missing = [...new Set(orders.filter((o) => !o.customer_name && o.user_id).map((o) => o.user_id))]
  const profileNames = new Map()
  for (let i = 0; i < missing.length; i += 200) {
    try {
      const profiles = await fetchAll('petite_profiles', (q) => q.select('id, name').in('id', missing.slice(i, i + 200)))
      for (const p of profiles) if (p.name && !isEmail(p.name)) profileNames.set(p.id, p.name)
    } catch {
      break
    }
  }
  const voucherOrders = orders.filter((o) => !o.customer_name && o.kind === 'voucher').map((o) => o.id)
  const giverNames = new Map()
  if (voucherOrders.length) {
    try {
      const vouchers = await fetchAll('gift_vouchers', (q) => q.select('order_id, giver_name').in('order_id', voucherOrders))
      for (const v of vouchers) if (v.giver_name && !isEmail(v.giver_name)) giverNames.set(v.order_id, v.giver_name)
    } catch {
      // vouchers table shape differs: names stay as they are
    }
  }
  const studioVouchers = await studioVoucherIds(orders.map((o) => o.voucher_id))
  const withItems = orders.map((order) => ({
    ...order,
    studio_gift: studioVouchers.has(order.voucher_id),
    customer_name: order.customer_name || profileNames.get(order.user_id) || giverNames.get(order.id) || null,
    items: items.filter((it) => it.order_id === order.id),
  }))
  // Search by customer name, child name, email or order number.
  const q = String(query.q || '').trim().toLowerCase()
  if (!q) return withItems
  return withItems.filter((order) =>
    [
      order.email,
      order.customer_name,
      orderRef(order.order_number),
      ...order.items.flatMap((item) => (Array.isArray(item.children) ? item.children.map((c) => c?.name) : [])),
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(q)),
  )
}

router.get(
  '/orders',
  route(async (req, res) => {
    res.json({ orders: await loadOrders(req.query) })
  }),
)

router.get(
  '/orders.csv',
  route(async (req, res) => {
    const orders = await loadOrders(req.query)
    const csv = toCsv(
      [
        { label: 'מספר הזמנה', value: (o) => orderRef(o.order_number) },
        { label: 'תאריך', value: (o) => o.created_at.slice(0, 10) },
        { label: 'סוג', value: (o) => (o.kind === 'gift_voucher' ? 'שובר מתנה' : 'חבילות') },
        { label: 'לקוח', key: 'email' },
        { label: 'סטטוס', key: 'status' },
        { label: 'חבילות', value: (o) => o.items.length },
        { label: 'חבילות', value: (o) => o.items.map((i) => i.package_name).join(' | ') },
        { label: 'מחיר מחירון', key: 'subtotal' },
        { label: 'הנחה', key: 'discount_total' },
        { label: 'שולם', key: 'total' },
        { label: 'קופון', key: 'coupon_code' },
        { label: 'משפיענית', value: (o) => o.influencer?.name || '' },
        { label: 'חבילות משובר', key: 'voucher_packages_used' },
        { label: 'מתנת סטודיו', value: (o) => (o.studio_gift ? 'כן' : '') },
      ],
      orders,
    )
    sendCsv(res, 'orders.csv', csv)
  }),
)

/**
 * Marks an order as a test order (or back): left out of sales, statistics and
 * influencer commissions. Needs the is_test column (migration 20261202000000).
 */
router.patch(
  '/orders/:id/test',
  route(async (req, res) => {
    const isTest = req.body?.isTest === true
    const db = getAdmin()
    const { error } = await db.from('orders').update({ is_test: isTest }).eq('id', req.params.id)
    if (error) {
      if (/is_test/.test(error.message || '')) throw new HttpError(409, 'צריך קודם להוסיף למסד הנתונים את העמודה is_test (מיגרציה 20261202000000)')
      throw error
    }
    await logChange(req, { entityId: `order:${req.params.id}`, action: isTest ? 'order_marked_test' : 'order_unmarked_test', summary: isTest ? 'סומנה כהזמנת ניסיון' : 'בוטל סימון הזמנת ניסיון' })
    res.json({ ok: true, isTest })
  }),
)

/** Cancel or refund. Gives back voucher packages and removes the order from commissions and stats. */
router.patch(
  '/orders/:id',
  route(async (req, res) => {
    const status = req.body?.status
    if (!['cancelled', 'refunded', 'paid'].includes(status)) throw new HttpError(400, 'Invalid status')
    const db = getAdmin()
    const order = unwrap(await db.from('orders').select('*').eq('id', req.params.id).single())
    const wasActive = order.status === 'paid'
    const nowActive = status === 'paid'

    unwrap(
      await db
        .from('orders')
        .update({
          status,
          cancelled_at: nowActive ? null : new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id),
    )

    if (wasActive && !nowActive && order.voucher_id && order.voucher_packages_used > 0) {
      await revertVoucher(order.voucher_id, order.voucher_packages_used)
      unwrap(
        await db
          .from('voucher_redemptions')
          .update({ reverted_at: new Date().toISOString() })
          .eq('order_id', order.id),
      )
    }
    if (wasActive && !nowActive && order.purchased_voucher_id) {
      unwrap(
        await db
          .from('gift_vouchers')
          .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
          .eq('id', order.purchased_voucher_id),
      )
    }
    res.json({ ok: true })
  }),
)

// ---------------------------------------------------------------------------
// Gift vouchers
// ---------------------------------------------------------------------------

router.get(
  '/vouchers',
  route(async (_req, res) => {
    const vouchers = await fetchAll('gift_vouchers', (q) => q.select('*').order('created_at', { ascending: false }))
    const redemptions = await fetchAll('voucher_redemptions', (q) => q.select('*').is('reverted_at', null))
    res.json({
      vouchers: vouchers.map((v) => ({
        ...buyerView(v),
        source: isStudioGift(v) ? 'studio' : 'purchase',
        internalNote: v.internal_note || '',
        boundEmail: v.bound_email || '',
        issuedBy: v.issued_by || '',
        buyerName: v.buyer_name,
        buyerEmail: v.buyer_email,
        pricePaid: Number(v.price_paid),
        packagesRemaining: v.packages_count - v.packages_redeemed,
        sentAt: v.sent_at,
        cancelledAt: v.cancelled_at,
        redemptions: redemptions
          .filter((r) => r.voucher_id === v.id)
          .map((r) => ({ orderId: r.order_id, packagesUsed: r.packages_used, createdAt: r.created_at })),
      })),
    })
  }),
)

/** Studio gift: free packages for friends, beta families and collaborations. No charge, no order, no payment. */
router.post(
  '/vouchers/studio-gift',
  route(async (req, res) => {
    const body = req.body || {}
    const packagesCount = Number(body.packagesCount)
    if (!Number.isInteger(packagesCount) || packagesCount < 1 || packagesCount > MAX_VOUCHER_PACKAGES) throw new HttpError(400, `אפשר להעניק בין חבילה אחת ל־${MAX_VOUCHER_PACKAGES} חבילות`)
    const recipientEmail = String(body.recipientEmail || '').trim().toLowerCase()
    if (recipientEmail && !isEmail(recipientEmail)) throw new HttpError(400, 'כתובת המייל של מקבל/ת המתנה אינה תקינה')
    let validUntil = null
    if (body.validUntil) {
      // The end of the chosen day in Israel (UTC+2/+3: 20:59 UTC is always inside that day).
      validUntil = /^\d{4}-\d{2}-\d{2}$/.test(body.validUntil) ? new Date(`${body.validUntil}T20:59:59.000Z`) : new Date(NaN)
      if (Number.isNaN(validUntil.getTime()) || validUntil < new Date()) throw new HttpError(400, 'תאריך התוקף חייב להיות עתידי')
    }
    // Personal: only the account with this email can redeem it. Otherwise whoever holds the code can.
    const personal = body.personal === true
    if (personal && !recipientEmail) throw new HttpError(400, 'למתנה אישית צריך את כתובת המייל של מקבל/ת המתנה')
    // The address can also only bind the gift, when the studio prefers to pass the link on by itself.
    const sendNow = Boolean(recipientEmail) && body.sendEmail !== false
    const voucher = await issueStudioGift({
      boundEmail: personal ? recipientEmail : '',
      issuedBy: req.user.name || req.user.email,
      packagesCount,
      recipientNames: requireString(body.recipientNames, 'recipientNames', { max: 200 }),
      recipientEmail: sendNow ? recipientEmail : '',
      personalMessage: requireString(body.personalMessage, 'personalMessage', { max: 600, optional: true }),
      internalNote: requireString(body.internalNote, 'internalNote', { max: 600, optional: true }),
      validUntil: validUntil?.toISOString() ?? null,
    })
    await logChange(req, { entityId: `voucher:${voucher.id}`, action: 'studio_gift', summary: `מתנת סטודיו: ${packagesCount} חבילות ל${voucher.recipient_names}` })
    let delivery = { emailed: false }
    try {
      delivery = await deliverVoucher(voucher, { total: 0 })
    } catch (err) {
      console.error('[vouchers] studio gift email failed', err)
    }
    res.status(201).json({ voucher: { ...buyerView(voucher), source: 'studio' }, emailed: Boolean(sendNow && delivery.emailed) })
  }),
)

router.post(
  '/vouchers/:id/resend',
  route(async (req, res) => {
    const voucher = unwrap(await getAdmin().from('gift_vouchers').select('*').eq('id', req.params.id).single())
    if (voucher.status === 'cancelled') throw new HttpError(409, 'השובר בוטל')
    if (!emailConfigured()) throw new HttpError(503, 'שליחת מיילים לא הוגדרה בשרת (RESEND_API_KEY)')
    const result = await deliverVoucher(voucher, { resend: true })
    res.json({ result, status: voucher.status })
  }),
)

/** The designed voucher as a standalone printable page (open, then print or save as PDF). */
router.get(
  '/vouchers/:id/download',
  route(async (req, res) => {
    const voucher = unwrap(await getAdmin().from('gift_vouchers').select('*').eq('id', req.params.id).single())
    const html = brandLayout(
      `<tr><td style="padding:8px 0 0;">${voucherCardHtml(voucher)}<p style="text-align:center;font-size:12px;color:#8A847C;margin-top:16px;">ניתן להדפיס או לשמור כ־PDF מהדפדפן</p></td></tr>`,
      { preheader: `שובר מתנה ${voucher.code}` },
    )
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="voucher-${voucher.code}.html"`)
    res.send(html)
  }),
)

router.post(
  '/vouchers/:id/cancel',
  route(async (req, res) => {
    const db = getAdmin()
    const voucher = unwrap(await db.from('gift_vouchers').select('*').eq('id', req.params.id).single())
    if (voucher.status === 'cancelled') return res.json({ ok: true })
    unwrap(
      await db
        .from('gift_vouchers')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq('id', voucher.id),
    )
    if (req.body?.refundOrder) {
      unwrap(
        await db
          .from('orders')
          .update({ status: 'refunded', cancelled_at: new Date().toISOString() })
          .eq('purchased_voucher_id', voucher.id),
      )
    }
    // Packages already opened stay with their families; only what is left is closed.
    await logChange(req, { entityId: `voucher:${voucher.id}`, action: 'voucher_cancelled', summary: `שובר בוטל: ${voucher.recipient_names}, נסגרו ${voucher.packages_count - voucher.packages_redeemed} מתוך ${voucher.packages_count} חבילות` })
    res.json({ ok: true })
  }),
)

// ---------------------------------------------------------------------------
// Settings (voucher prices, voucher email text, room price)
// ---------------------------------------------------------------------------

router.get(
  '/settings',
  route(async (_req, res) => {
    res.json({
      roomPrice: await getSetting('room_price'),
      giftVoucherPrices: await getSetting('gift_voucher_prices'),
      giftVoucherEmail: await getSetting('gift_voucher_email'),
      guideVideos: await getSetting('guide_videos'),
      applicationGuides: await getSetting('application_guides'),
      magazineArticles: (await getSetting('magazine_articles')) || [],
      supplierBenefits: (await getSetting('supplier_benefits')) || [],
      packageMapping: await getSetting('package_mapping'),
      themeColorScales: await getSetting('theme_color_scales'),
      linkAlerts: await getSetting('link_alerts'),
      defaults: DEFAULT_SETTINGS,
      emailConfigured: emailConfigured(),
      paymentProvider: (process.env.PAYMENT_PROVIDER || 'demo').toLowerCase(),
    })
  }),
)

router.put(
  '/settings',
  route(async (req, res) => {
    const body = req.body || {}
    if (body.roomPrice !== undefined) {
      const price = optionalNumber(body.roomPrice, 'roomPrice', { min: 1, max: 100000 })
      await setSetting('room_price', price)
    }
    if (body.giftVoucherPrices !== undefined) {
      const prices = {}
      for (let count = 1; count <= MAX_VOUCHER_PACKAGES; count += 1) {
        const value = optionalNumber(body.giftVoucherPrices?.[count], `price for ${count}`, { min: 1, max: 100000 })
        if (value !== null) prices[String(count)] = value
      }
      await setSetting('gift_voucher_prices', prices)
    }
    if (body.giftVoucherEmail !== undefined) {
      const template = {}
      for (const key of Object.keys(DEFAULT_SETTINGS.gift_voucher_email)) {
        template[key] = requireString(body.giftVoucherEmail?.[key], key, { max: 2000, optional: true }) ||
          DEFAULT_SETTINGS.gift_voucher_email[key]
      }
      await setSetting('gift_voucher_email', template)
    }
    if (body.guideVideos !== undefined) {
      if (!Array.isArray(body.guideVideos) || body.guideVideos.length > 12) throw new HttpError(400, 'Invalid guideVideos')
      const videos = body.guideVideos.map((video, index) => {
        const videoUrl = requireString(video?.videoUrl, 'videoUrl', { max: 500, optional: true })
        if (videoUrl && !/^https:\/\//i.test(videoUrl)) throw new HttpError(400, 'קישור וידאו חייב להתחיל ב-https://')
        return {
          id: requireString(video?.id, 'id', { max: 40, optional: true }) || `lesson-${index + 1}`,
          title: requireString(video?.title, 'title', { max: 120 }),
          description: requireString(video?.description, 'description', { max: 400, optional: true }),
          image: requireString(video?.image, 'image', { max: 500, optional: true }),
          videoUrl,
          published: video?.published !== false,
          ageGroups: Array.isArray(video?.ageGroups) ? video.ageGroups.filter((x) => typeof x === 'string' && /^\d{1,2}-\d{1,2}$/.test(x)).slice(0, 8) : [],
        }
      })
      await setSetting('guide_videos', videos)
    }
    if (body.applicationGuides !== undefined) {
      if (!Array.isArray(body.applicationGuides) || body.applicationGuides.length > 12) {
        throw new HttpError(400, 'Invalid applicationGuides')
      }
      const guides = body.applicationGuides.map((guide, index) => ({
        id: (requireString(guide?.id, 'id', { max: 40, optional: true }) || `guide-${index + 1}`).replace(/[^a-z0-9-]/gi, ''),
        title: requireString(guide?.title, 'title', { max: 120 }),
        subtitle: requireString(guide?.subtitle, 'subtitle', { max: 200, optional: true }),
        summary: requireString(guide?.summary, 'summary', { max: 400, optional: true }),
        body: requireString(guide?.body, 'body', { max: 20000, optional: true }),
        image: requireString(guide?.image, 'image', { max: 1000, optional: true }),
        packageIds: Array.isArray(guide?.packageIds) ? guide.packageIds.filter(x=>typeof x==='string').slice(0,100) : [],
        walls: Array.isArray(guide?.walls) ? guide.walls.filter(x=>['paint','covering'].includes(x)) : [],
        minAge: Number.isFinite(guide?.minAge) ? Math.max(0,Math.min(18,guide.minAge)) : null,
        maxAge: Number.isFinite(guide?.maxAge) ? Math.max(0,Math.min(18,guide.maxAge)) : null,

      }))
      await setSetting('application_guides', guides)
    }
    if (body.magazineArticles !== undefined) {
      if (!Array.isArray(body.magazineArticles) || body.magazineArticles.length > 500) throw new HttpError(400,'Invalid magazine articles')
      const ids = new Set()
      const articles = body.magazineArticles.map(a=>{
        const id=requireString(a?.id,'id',{max:80})
        if(ids.has(id)) throw new HttpError(400,'Duplicate article id')
        ids.add(id)
        const category=requireString(a?.category,'category',{max:40})
        if(!['THE DESIGN EDIT','SEASONAL EDIT','STUDIO PICKS','STUDIO NOTES'].includes(category)) throw new HttpError(400,'Invalid category')
        const status=requireString(a?.status,'status',{max:20})
        if(!['draft','scheduled','published'].includes(status)) throw new HttpError(400,'Invalid status')
        const date=a?.publishAt ? new Date(a.publishAt) : null
        if((status!=='draft'&&!date)||(date&&Number.isNaN(date.getTime()))) throw new HttpError(400,'Invalid publication date')
        return {id,category,status,publishAt:date?.toISOString()||null,title:requireString(a?.title,'title',{max:180}),subtitle:requireString(a?.subtitle,'subtitle',{max:500,optional:true}),image:requireString(a?.image,'image',{max:1000,optional:true}),body:requireString(a?.body,'body',{max:20000,optional:true}),minAge:Number.isFinite(a?.minAge)?a.minAge:null,maxAge:Number.isFinite(a?.maxAge)?a.maxAge:null,newsletter:a?.newsletter===true}
      })
      await setSetting('magazine_articles',articles)
    }
    if (body.supplierBenefits !== undefined) {
      if (!Array.isArray(body.supplierBenefits) || body.supplierBenefits.length > 60) throw new HttpError(400, 'Invalid supplierBenefits')
      await setSetting('supplier_benefits', body.supplierBenefits.map((b, index) => {
        const url = requireString(b?.url, 'url', { max: 1000, optional: true })
        if (url && !/^https:\/\//i.test(url)) throw new HttpError(400, 'קישור הטבה חייב להתחיל ב-https://')
        return {
          id: requireString(b?.id, 'id', { max: 80, optional: true }) || `benefit-${index + 1}`,
          supplier: requireString(b?.supplier, 'supplier', { max: 120 }),
          text: requireString(b?.text, 'text', { max: 600, optional: true }),
          code: requireString(b?.code, 'code', { max: 60, optional: true }),
          image: requireString(b?.image, 'image', { max: 1000, optional: true }),
          url,
          published: b?.published === true,
        }
      }))
    }
    if (body.linkAlerts !== undefined) {
      await setSetting('link_alerts', { email: body.linkAlerts?.email !== false })
    }
    if (body.themeColorScales !== undefined) {
      await setSetting('theme_color_scales', cleanThemeColorScales(body.themeColorScales))
    }
    if (body.packageMapping !== undefined) {
      await setSetting('package_mapping', cleanPackageMapping(body.packageMapping))
    }
    res.json({ ok: true })
  }),
)

// ---------------------------------------------------------------------------
// Broken product links
// ---------------------------------------------------------------------------

router.get(
  '/links',
  route(async (req, res) => {
    const links = await fetchAll('product_link_checks', (q) => {
      let builder = q.select('*').order('package_name').order('category')
      if (req.query.status) builder = builder.eq('status', req.query.status)
      return builder
    })
    const activeRun = unwrap(
      await getAdmin().from('link_check_runs').select('*').is('finished_at', null).limit(1).maybeSingle(),
    )
    // Broken links in packages customers already bought come first.
    const purchases = await purchaseCounts()
    const withPurchases = links.map((link) => ({ ...link, purchases: purchases.get(link.package_id) || 0 }))
    res.json({ links: withPurchases, counts: await linkCounts(), lastRun: await lastFinishedRun(), activeRun, scraping: await getScrapingUsage() })
  }),
)

/** Starts (or continues) a manual check. The admin page calls it again while `remaining > 0`. */

// ---------------------------------------------------------------------------
// AI visualizations and teasers (drafts for approval)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Personal consult: Google Calendar connection and service settings
// ---------------------------------------------------------------------------

router.get(
  '/google/status',
  route(async (_req, res) => {
    res.json(await connectionStatus())
  }),
)

/** Packages management: purchases and link problems for the packages flowchart. */
router.get(
  '/packages/overview',
  route(async (_req, res) => {
    res.json(await packagesContext())
  }),
)

/** Packages agent: answers about the packages and proposes changes the admin approves. */
router.post(
  '/packages/agent',
  route(async (req, res) => {
    res.json(await askPackagesAgent(req.body || {}))
  }),
)

/** AI design assistant: a visual change in plain words → CSS for the live site (previewed before publishing). */
router.post(
  '/ai-design/style',
  route(async (req, res) => {
    res.json(await suggestStyleChange(req.body || {}))
  }),
)

/** Code agent: changes the site's real code (two calls, each within the server's time limit). */
router.post(
  '/code-agent/step',
  route(async (req, res) => {
    const result = await codeAgentStep(req.body || {})
    if (result.committed) await logChange(req, { entityId: 'site-code', action: 'code-agent', summary: `${result.summary} (${result.sha.slice(0, 7)})`, after: { sha: result.sha, files: result.files } })
    res.json(result)
  }),
)
router.get(
  '/code-agent/status',
  route(async (req, res) => {
    if (!req.query.sha) return res.json({ configured: codeAgentConfigured() })
    res.json(await codeChangeStatus(String(req.query.sha)))
  }),
)
router.post(
  '/code-agent/publish',
  route(async (req, res) => {
    const result = await publishCodeChange(String(req.body?.sha || ''))
    await logChange(req, { entityId: 'site-code', action: 'code-agent-publish', summary: `published ${result.sha.slice(0, 7)}`, after: result })
    res.json(result)
  }),
)
router.post(
  '/code-agent/discard',
  route(async (req, res) => {
    res.json(await discardCodeChange(String(req.body?.sha || '')))
  }),
)
router.post(
  '/code-agent/undo',
  route(async (req, res) => {
    res.json(await undoCodeChange(String(req.body?.sha || '')))
  }),
)

router.get(
  '/google/connect-url',
  route(async (_req, res) => {
    res.json({ url: connectUrl() })
  }),
)

router.post(
  '/google/disconnect',
  route(async (_req, res) => {
    await disconnect()
    res.json(await connectionStatus())
  }),
)

/** Reads the connected calendar once (busy times in the next week) to prove the connection works. */
router.post(
  '/google/test',
  route(async (_req, res) => {
    const now = new Date()
    const busy = await busyTimes(now, new Date(now.getTime() + 7 * 86400000))
    res.json({ ok: true, busyCount: busy.length })
  }),
)

router.get(
  '/consult/settings',
  route(async (_req, res) => {
    res.json({ settings: await getConsultSettings(), google: await connectionStatus() })
  }),
)

router.put(
  '/consult/settings',
  route(async (req, res) => {
    res.json({ settings: await saveConsultSettings(req.body || {}) })
  }),
)

/** The free slots customers would see now (preview for the admin). */
router.get(
  '/consult/slots',
  route(async (_req, res) => {
    res.json(await availableSlots())
  }),
)

/** Is the AI connected? Key, available models and a tiny live call. */
router.get(
  '/ai/check',
  route(async (_req, res) => {
    res.json(await checkGemini())
  }),
)

router.get(
  '/ai/settings',
  route(async (_req, res) => {
    res.json({ ...(await getAiSettings()), defaults: DEFAULT_PROMPTS })
  }),
)

router.put(
  '/ai/settings',
  route(async (req, res) => {
    await saveAiSettings(req.body || {})
    res.json(await getAiSettings())
  }),
)

/** One AI version (render or teaser) from a source image; returned as a draft image URL. */
router.post(
  '/ai/generate',
  route(async (req, res) => {
    const body = req.body || {}
    if (!['render', 'teaser'].includes(body.kind) && !body.mode) throw new HttpError(400, 'סוג לא תקין')
    const origin = req.headers.origin
    const siteOrigin = origin && isAllowedOrigin(origin) ? origin : (process.env.FRONTEND_URL || 'https://petite-dreams.com').replace(/\/$/, '')
    const produce = () => generateDesignVariant(
      {
        kind: body.kind,
        sourceUrl: body.mode==='studio-render' && body.sourceUrl==='' ? '' : requireString(body.sourceUrl, 'sourceUrl', { max: 2000 }),
        themeName: String(body.themeName || '').slice(0, 120),
        themeNote: String(body.themeNote || '').slice(0, 1000),
        scale: body.scale,
        wall: body.wall === 'covering' ? 'covering' : 'paint',
        refs: body.refs || {},
        fixNote: String(body.fixNote || '').slice(0, 1000),
        mode: typeof body.mode === 'string' ? body.mode : undefined,
        prompt: String(body.prompt || '').slice(0, 2000),
        engine: typeof body.engine === 'string' ? body.engine.slice(0, 80) : '',
      },
      { siteOrigin, isAllowedOrigin },
    )
    const studio=body.refs?.studio===true||['studio-render','studio-angle','studio-teaser'].includes(body.mode)
    const kind=body.mode==='studio-teaser'?'teaser':body.mode==='studio-angle'?'angle':body.mode==='touchup'?'touchup':'render'
    const estimate=studio&&kind!=='teaser'?(await getAiSettings()).costPerImage:null
    const result=studio?await withStudioUsage(getAdmin(),kind,estimate,produce):await produce()
    res.json(result)
  }),
)

// ---------------------------------------------------------------------------
// Change history (admin_change_log) and restore
// ---------------------------------------------------------------------------

/** Logs a change made from the admin screens (e.g. a theme product list saved). */
router.post(
  '/history',
  route(async (req, res) => {
    const entityId = requireString(req.body?.entityId, 'entityId', { max: 200 })
    const action = requireString(req.body?.action, 'action', { max: 60 })
    await logChange(req, { entityId, action, summary: req.body?.summary || '', before: req.body?.before ?? null, after: req.body?.after ?? null })
    res.json({ ok: true })
  }),
)

router.get(
  '/history',
  route(async (req, res) => {
    const entity = String(req.query.entity || '')
    try {
      const rows = await fetchAll('admin_change_log', (q) => {
        let b = q.select('id, entity_id, action, summary, actor, created_at').order('created_at', { ascending: false }).limit(100)
        if (entity) b = b.eq('entity_id', entity)
        return b
      })
      res.json({ entries: rows.slice(0, 100) })
    } catch {
      res.json({ entries: [], error: 'טבלת ההיסטוריה עדיין לא נוצרה במסד הנתונים' })
    }
  }),
)

/** Puts a stored package / list back the way it was before a logged change. */
router.post(
  '/history/:id/restore',
  route(async (req, res) => {
    const db = getAdmin()
    const entry = unwrap(await db.from('admin_change_log').select('*').eq('id', req.params.id).single())
    if (!entry.before || typeof entry.before !== 'object') throw new HttpError(409, 'אין נתונים לשחזור בשינוי הזה')
    const current = unwrap(await db.from('app_packages').select('id, data').eq('id', entry.entity_id).maybeSingle())
    if (!current) throw new HttpError(404, 'הרשומה לא נמצאה')
    unwrap(await db.from('app_packages').update({ data: entry.before, updated_at: new Date().toISOString() }).eq('id', entry.entity_id))
    await logChange(req, { entityId: entry.entity_id, action: 'restored', summary: `שוחזר למצב שלפני: ${entry.summary || entry.action}`, before: current.data, after: entry.before })
    res.json({ ok: true })
  }),
)

// ---------------------------------------------------------------------------
// Design studio (phone + desktop)
// ---------------------------------------------------------------------------

router.get(
  '/studio',
  route(async (_req, res) => {
    const [state, preferences] = await Promise.all([studioState(), getSetting('studio_preferences')])
    res.set('Cache-Control','no-store').json({ ...state, preferences })
  }),
)

router.put('/studio/preferences', route(async (req, res) => {
  const preferences = studioPreferences(req.body)
  await setSetting('studio_preferences', preferences)
  res.json({ preferences })
}))

/** Variant picker: every model under a product link (AliExpress API, else the page). */
router.post('/products/variants', route(async (req, res) => {
  res.json(await productVariants(requireString(req.body?.url, 'url', { max: 2000 })))
}))

/** Catalog photo on white, from the supplier's own pixels (no redrawing); original kept. */
router.post('/products/process-image', route(async (req, res) => {
  const label = String(req.body?.label || '').slice(0, 200)
  res.json(await processProductImage(requireString(req.body?.url, 'url', { max: 2000 }), { label }))
}))

/** The best supplier photo for a model (its own picture, else the sharpest on white). */
router.post('/products/pick-image', route(async (req, res) => {
  const images = (Array.isArray(req.body?.images) ? req.body.images : []).filter((u) => /^https?:\/\//.test(String(u))).slice(0, 12)
  res.json({ image: await pickBestImage(images, { variantImage: String(req.body?.variantImage || '').slice(0, 2000) }) })
}))

/** Affiliate link to the exact model (…?sku_id=) and whether AliExpress keeps the model on redirect. */
router.post('/products/variant-link', route(async (req, res) => {
  res.json(await variantAffiliateLink(requireString(req.body?.url, 'url', { max: 2000 }), String(req.body?.skuId || '').replace(/\D/g, '').slice(0, 30)))
}))

/** Suggested category, styles, colors and materials for a product (editable). */
router.post('/products/tags', route(async (req, res) => {
  const body = req.body || {}
  res.json(await suggestProductTags({ title: String(body.title || ''), variant: String(body.variant || ''), image: String(body.image || ''), categories: Array.isArray(body.categories) ? body.categories.map(String) : [] }))
}))

/** Background image preparation for products waiting in the review queue. */
router.post('/studio/prepare', route(async (req, res) => {
  res.json(await prepareStudioItems({ limit: Math.min(6, Math.max(1, Number(req.body?.limit) || 3)) }))
}))

/** One product's image again (card › "עיבוד מחדש" with the automatic choice). */
router.post('/studio/items/:id/prepare', route(async (req, res) => {
  const item = (await studioState()).items.find((i) => i.id === req.params.id)
  if (!item) throw new HttpError(404, 'הפריט לא נמצא')
  res.json({ item: await prepareStudioItem(item) })
}))

router.post(
  '/studio/items',
  route(async (req, res) => {
    res.json({ item: await addStudioItem(req.body || {}) })
  }),
)

router.patch(
  '/studio/items/:id',
  route(async (req, res) => {
    const item = await updateStudioItem(req.params.id, req.body || {})
    if (!item) throw new HttpError(404, 'הפריט לא נמצא')
    res.json({ item })
  }),
)

router.delete(
  '/studio/items/:id',
  route(async (req, res) => {
    await deleteStudioItem(req.params.id)
    res.json({ ok: true })
  }),
)

router.post(
  '/studio/folders',
  route(async (req, res) => {
    res.json({ folders: await saveFolder(req.body || {}) })
  }),
)

router.delete(
  '/studio/folders/:id',
  route(async (req, res) => {
    res.json({ folders: await deleteFolder(req.params.id) })
  }),
)

/** Import bookmarks exported from Raindrop (CSV). */
router.post(
  '/studio/import',
  route(async (req, res) => {
    res.json(await importRaindropCsv(req.body?.csv))
  }),
)

// ---------------------------------------------------------------------------
// Affiliate links
// ---------------------------------------------------------------------------

router.get(
  '/affiliate/status',
  route(async (_req, res) => {
    res.json({ providers: affiliateStatus() })
  }),
)

/** Affiliate links for the given product URLs (used when products are saved or replaced). */
router.post(
  '/affiliate/convert',
  route(async (req, res) => {
    const urls = (Array.isArray(req.body?.urls) ? req.body.urls : []).slice(0, 200)
    res.json({ results: await convertLinks(urls), providers: affiliateStatus() })
  }),
)

/** Converts every stored link that has no affiliate link yet. Call again while `remaining > 0`. */
router.post(
  '/affiliate/convert-all',
  route(async (req, res) => {
    res.json(await convertAllStoredLinks({ retryFailed: req.body?.retryFailed === true }))
  }),
)

/**
 * Affiliate report: clicks measured on the site (by product and package) and,
 * when the account is connected, orders and commissions reported by AliExpress.
 */
router.get(
  '/affiliate/report',
  route(async (req, res) => {
    const to = req.query.to ? new Date(`${req.query.to}T23:59:59`) : new Date()
    const from = req.query.from ? new Date(`${req.query.from}T00:00:00`) : new Date(to.getTime() - 30 * 86400000)
    let clicks = []
    let clicksError = ''
    try {
      clicks = await fetchAll('product_clicks', (q) =>
        q.select('url, product_name, package_id, created_at').gte('created_at', from.toISOString()).lte('created_at', to.toISOString()),
      )
    } catch {
      clicksError = 'טבלת ההקלקות עדיין לא נוצרה במסד הנתונים'
    }
    let orders = null
    let ordersError = ''
    if (aliexpressConfigured()) {
      try {
        orders = attributeOrders(await listAliexpressOrders(from, to), clicks)
      } catch (err) {
        ordersError = `לא הצלחנו למשוך הזמנות מ-AliExpress: ${err.message}`
      }
    }
    res.json({ from: from.toISOString(), to: to.toISOString(), providers: affiliateStatus(), clicks, clicksError, orders, ordersError })
  }),
)

/** Broken images in the packages: report, or (apply) copy what still loads and drop what is gone. */
router.post(
  '/images/repair',
  route(async (req, res) => {
    res.json(await repairImages({ apply: req.body?.apply === true }))
  }),
)

/** Product details from shop links: name, image, price, availability, supplier, AI name suggestion. */
router.post(
  '/products/inspect',
  route(async (req, res) => {
    const urls = (Array.isArray(req.body?.urls) ? req.body.urls : [])
      .map((u) => String(u || '').trim())
      .filter((u) => /^https?:\/\//i.test(u) && u.length <= 2000)
    if (!urls.length) throw new HttpError(400, 'לא נמצאו קישורים')
    res.json({ products: await inspectProducts(urls) })
  }),
)

/** The product's image gallery, to pick the image saved with a replacement. */
router.get(
  '/products/gallery',
  route(async (req, res) => {
    const url = requireString(req.query.url, 'url', { max: 2000 })
    const { images, variants } = await productGallery(url)
    res.json({ images, variants })
  }),
)

/** Copies a product image to the site's own storage (it keeps working if the shop removes it). */
router.post(
  '/products/store-image',
  route(async (req, res) => {
    res.json({ url: await storeProductImage(requireString(req.body?.url, 'url', { max: 2000 })) })
  }),
)

/** AI cleanup of a product photo: white background, no captions/arrows/logos; original kept. */
router.post(
  '/products/clean-image',
  route(async (req, res) => {
    res.json(await cleanProductImage(requireString(req.body?.url, 'url', { max: 2000 })))
  }),
)

/** AI suggestion of where each uploaded design image belongs (scale, teaser / render, wall type). */
router.post(
  '/media/classify',
  route(async (req, res) => {
    const images = Array.isArray(req.body?.images) ? req.body.images.slice(0, 24) : []
    const scales = Array.isArray(req.body?.scales) ? req.body.scales.slice(0, 12) : []
    if (!images.length || !scales.length) throw new HttpError(400, 'חסרות תמונות או גוונים')
    const theme = requireString(req.body?.theme, 'theme', { max: 120 })
    res.json({ results: await classifyThemeImages({ theme, scales, images }) })
  }),
)

/** Products replaced while temporarily unavailable, still followed. */
router.get(
  '/links/watched',
  route(async (_req, res) => {
    res.json({ watched: await watchedProducts() })
  }),
)

router.post(
  '/links/watched/check',
  route(async (_req, res) => {
    res.json({ watched: await checkWatchedProducts({ budgetMs: 80000 }) })
  }),
)

/** Brings a product back into its packages (only when the admin asks). */
router.post(
  '/links/watched/restore',
  route(async (req, res) => {
    res.json({ result: await restoreWatched(requireString(req.body?.url, 'url', { max: 2000 })) })
  }),
)

router.post(
  '/links/watched/remove',
  route(async (req, res) => {
    await unwatch(requireString(req.body?.url, 'url', { max: 2000 }))
    res.json({ ok: true })
  }),
)

router.post(
  '/links/run',
  route(async (_req, res) => {
    const run = await startRun('manual')
    const result = await processRun(run, { budgetMs: 40000 })
    res.json(result)
  }),
)

router.post(
  '/links/:id/replace',
  route(async (req, res) => {
    const url = requireString(req.body?.url, 'url', { max: 2000 })
    if (!/^https?:\/\//i.test(url)) throw new HttpError(400, 'קישור לא תקין')
    const everywhere = req.body?.everywhere === true
    const image = typeof req.body?.image === 'string' && /^https?:\/\//.test(req.body.image) ? req.body.image : ''
    res.json({ result: await replaceLinkInPackage(req.params.id, url, { everywhere, image }) })
  }),
)

/** Working replacement links for one broken link (other packages, cleaned URL, supplier search). */
router.post(
  '/links/:id/visual-match',
  route(async (req, res) => {
    const image = typeof req.body?.image === 'string' && /^https?:\/\//.test(req.body.image) ? req.body.image : ''
    const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 200) : ''
    res.json(await matchToVisualization(req.params.id, { image, title }))
  }),
)

router.get(
  '/links/:id/suggestions',
  route(async (req, res) => {
    const { suggestions, original, diagnostics } = await suggestReplacements(req.params.id)
    res.json({ suggestions, original, diagnostics })
  }),
)

/** Swaps broken links for the same product's working link from another package. Call until `remaining` is 0. */
router.post(
  '/links/auto-fix',
  route(async (req, res) => {
    const exclude = Array.isArray(req.body?.exclude)
      ? req.body.exclude.filter((value) => typeof value === 'string').slice(0, 2000)
      : []
    res.json(await autoFixBrokenLinks({ exclude }))
  }),
)

router.post(
  '/links/:id/handled',
  route(async (req, res) => {
    const handled = req.body?.handled !== false
    const db = getAdmin()
    const row = unwrap(await db.from('product_link_checks').select('url').eq('id', req.params.id).single())
    // A link is the same product everywhere it is used, so it is handled everywhere.
    unwrap(
      await db
        .from('product_link_checks')
        .update({ handled_at: handled ? new Date().toISOString() : null })
        .eq('url', row.url),
    )
    res.json({ ok: true })
  }),
)

router.post(
  '/links/:id/recheck',
  route(async (req, res) => {
    const db = getAdmin()
    const row = unwrap(await db.from('product_link_checks').select('*').eq('id', req.params.id).single())
    // The admin asked for this one: use every way we have to reach the page.
    const result = await checkLink(row.url, { delay: 1500, thorough: true })
    const now = new Date().toISOString()
    const status = nextStatus(row, result)
    const problem = status === 'ok' ? '' : result.problem
    // Same link, same result — update every package that uses it.
    const sameLink = unwrap(await db.from('product_link_checks').select('*').eq('url', row.url))
    for (const other of sameLink) {
      await updateCheckRow(
        db,
        other.id,
        {
          status,
          http_status: result.httpStatus,
          problem,
          last_checked_at: now,
          consecutive_failures: result.status === 'broken' ? other.consecutive_failures + 1 : 0,
          first_failed_at: result.status === 'broken' ? other.first_failed_at || now : null,
        },
        availabilityColumns(other, status, problem, result, now),
      )
    }
    res.json({ result, status })
  }),
)

/**
 * The admin opened the link and saw the product: mark it working in every
 * package that uses it. Later automatic checks that are merely blocked keep it
 * "ok"; only a clear failure (404, product removed) changes it again.
 */
router.post(
  '/links/:id/verify',
  route(async (req, res) => {
    const db = getAdmin()
    const row = unwrap(await db.from('product_link_checks').select('url').eq('id', req.params.id).single())
    const now = new Date().toISOString()
    unwrap(
      await db
        .from('product_link_checks')
        .update({
          status: 'ok',
          problem: '',
          http_status: null,
          consecutive_failures: 0,
          first_failed_at: null,
          handled_at: null,
          last_checked_at: now,
        })
        .eq('url', row.url),
    )
    res.json({ ok: true })
  }),
)

/**
 * Diagnoses one link step by step: the direct request, then the scraping service.
 * Shows the admin exactly why a link is "לא ניתן לאמת".
 */
router.get(
  '/links/diagnose',
  route(async (req, res) => {
    const url = requireString(req.query.url, 'url', { max: 2000 })
    if (!/^https?:\/\//i.test(url)) throw new HttpError(400, 'קישור לא תקין')
    const started = Date.now()
    let direct
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' },
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
      })
      const html = await response.text()
      direct = { status: response.status, finalUrl: response.url, bytes: html.length, blocked: isBlockedHtml(html) }
    } catch (err) {
      direct = { status: null, error: String(err?.message || err) }
    }
    const scraped = direct.blocked !== false ? await scrapePage(url) : null
    res.json({
      url,
      direct,
      scraping: scraped ? { ok: Boolean(scraped.html), reason: scraped.reason, attempts: scraped.attempts } : 'not needed',
      result: await checkLink(url, { delay: 1000 }),
      ms: Date.now() - started,
    })
  }),
)

router.post(
  '/links/report',
  route(async (_req, res) => {
    const run = await lastFinishedRun()
    if (!run) throw new HttpError(409, 'עדיין לא בוצעה בדיקה')
    res.json(await sendLinkReport(run))
  }),
)

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

const GRANULARITIES = new Set(['day', 'week', 'month', 'year'])

router.get(
  '/stats',
  route(async (req, res) => {
    const { from, to } = parseDateRange(req.query, 30)
    const granularity = GRANULARITIES.has(req.query.granularity) ? req.query.granularity : 'day'
    res.json(await computeStats({ from, to, granularity, compare: req.query.compare !== 'false' }))
  }),
)

router.get(
  '/stats.csv',
  route(async (req, res) => {
    const { from, to } = parseDateRange(req.query, 30)
    const granularity = GRANULARITIES.has(req.query.granularity) ? req.query.granularity : 'day'
    const stats = await computeStats({ from, to, granularity, compare: true })
    const rows = []
    const add = (section, label, value, previous) => rows.push({ section, label, value, previous: previous ?? '' })
    const s = stats.sales
    const p = stats.previous?.sales || {}
    add('מכירות', 'רכישות', s.totalPurchases, p.totalPurchases)
    add('מכירות', 'לקוחות ייחודיים', s.uniqueBuyers, p.uniqueBuyers)
    add('מכירות', 'הכנסות', s.revenue, p.revenue)
    add('מכירות', 'סכום רכישה ממוצע', s.averageOrder, p.averageOrder)
    add('מכירות', 'חבילות שנרכשו', s.packagesSold, p.packagesSold)
    add('מכירות', 'רכישות חבילה ראשונה', s.firstPackagePurchases, p.firstPackagePurchases)
    add('מכירות', 'שדרוגים', s.upgradePurchases, p.upgradePurchases)
    add('מכירות', 'הזמנות עם כמה חדרים', s.multiRoomOrders, p.multiRoomOrders)
    add('מכירות', 'הזמנות עם הנחת אחים', s.siblingDiscountOrders, p.siblingDiscountOrders)
    add('מכירות', 'הכנסות מחבילות חדשות', s.newPackageRevenue, p.newPackageRevenue)
    add('מכירות', 'הכנסות משדרוגים', s.upgradeRevenue, p.upgradeRevenue)
    for (const entry of s.topPackages) add('חבילות נמכרות', entry.name, entry.count)
    for (const entry of s.byTheme) add('לפי נושא', entry.name, entry.count)
    for (const entry of s.byColor) add('לפי סקלת צבעים', entry.name, entry.count)
    add('ילדים', 'ילדים שהוזנו בשאלון', stats.children.childrenEntered, stats.previous?.children.childrenEntered)
    add('ילדים', 'ילדים ברכישות', stats.children.childrenPurchased, stats.previous?.children.childrenPurchased)
    for (const entry of stats.children.byAgeBucket) add('ילדים לפי קבוצת גיל (שאלון)', entry.name, entry.count)
    for (const entry of stats.children.purchasedByAgeBucket) add('ילדים לפי קבוצת גיל (רוכשים)', entry.name, entry.count)
    for (const [gender, count] of Object.entries(stats.children.byGender)) add('ילדים לפי מגדר', gender, count)
    const r = stats.rooms
    const pr = stats.previous?.rooms || {}
    add('חדרים', 'חדרים שנרכשו', r.roomsPurchased, pr.roomsPurchased)
    add('חדרים', 'חדרים משותפים', r.sharedRooms, pr.sharedRooms)
    add('חדרים', 'משפחות עם כמה חדרים', r.familiesMultipleRooms, pr.familiesMultipleRooms)
    add('חדרים', 'לקוחות חוזרים', r.returningCustomers, pr.returningCustomers)
    add('חדרים', 'חבילות שהועברו לארכיון', r.archivedPackages, pr.archivedPackages)
    const q = stats.questionnaire
    const pq = stats.previous?.questionnaire || {}
    add('שאלון', 'התחלות', q.started, pq.started)
    add('שאלון', 'השלמות', q.completed, pq.completed)
    add('שאלון', 'הגיעו לסל', q.reachedCart, pq.reachedCart)
    add('שאלון', 'רכישות', q.purchased, pq.purchased)
    add('שאלון', 'אחוז המרה', q.conversionRate, pq.conversionRate)
    for (const point of stats.series) add('לפי תקופה', point.key, `${point.orders} רכישות / ₪${point.revenue}`)

    const csv = toCsv(
      [
        { label: 'נושא', key: 'section' },
        { label: 'מדד', key: 'label' },
        { label: 'ערך', key: 'value' },
        { label: 'תקופה קודמת', key: 'previous' },
      ],
      rows,
    )
    sendCsv(res, `dashboard-${req.query.from || 'from'}-${req.query.to || 'to'}.csv`, csv)
  }),
)

// ── Email previews and test sends (the designs, filled with sample data) ──────────────────────────────
const SAMPLE_ITEM = (name, theme) => ({
  children: [{ name }],
  package_name: theme,
  package_snapshot: { name: theme, heroImage: '/assets/hero-room.jpg' },
})
const SAMPLE_VOUCHER = {
  id: 'sample',
  code: 'PD-GIFT4827',
  packages_count: 1,
  recipient_names: 'משפחת כהן',
  recipient_email: 'family@example.com',
  giver_name: 'מיכל',
  personal_message: 'מאחלת לכם המון השראה, יצירה והנאה\nבעיצוב חדר החלומות שלכם!\n\nבאהבה,',
  delivery_method: 'email',
  // A new voucher: two years from today.
  get valid_until() {
    const date = new Date()
    date.setUTCFullYear(date.getUTCFullYear() + 2)
    return date.toISOString()
  },
}

async function sampleEmail(kind) {
  const contacts = await siteContacts()
  if (kind === 'order-one') return orderConfirmationEmail({ order: { order_number: 1016 }, items: [SAMPLE_ITEM('ארד', 'חיות — גוונים חמים וטבעיים')], contacts })
  if (kind === 'order-many')
    return orderConfirmationEmail({
      order: { order_number: 1017 },
      items: [SAMPLE_ITEM('ארד', 'חיות — גוונים חמים וטבעיים'), SAMPLE_ITEM('נועה ומאיה', 'גן חלומי — גוונים רכים')],
      contacts,
    })
  if (kind === 'gift-recipient') return voucherRecipientEmail(SAMPLE_VOUCHER, null, contacts)
  if (kind === 'gift-buyer') return voucherBuyerEmail(SAMPLE_VOUCHER, { orderNumber: 1018, total: 540 }, contacts)
  throw new HttpError(400, 'סוג מייל לא מוכר')
}

router.get(
  '/emails/preview',
  route(async (req, res) => {
    const email = await sampleEmail(String(req.query.kind || ''))
    res.json({ subject: email.subject, html: email.html })
  }),
)

router.post(
  '/emails/test',
  route(async (req, res) => {
    const to = String(req.body?.to || req.user?.email || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new HttpError(400, 'כתובת מייל לא תקינה')
    const email = await sampleEmail(String(req.body?.kind || ''))
    const result = await sendEmail({ to, ...email, subject: `[ניסיון] ${email.subject}` })
    res.json({ sent: result.sent, reason: result.reason || '', to })
  }),
)

router.get('/product-reports', route(async (req, res) => res.json({ reports: await listProductReports() })))
router.post('/product-reports/:id', route(async (req, res) => res.json({ report: await markProductReport(req.params.id, req.body?.status) })))

// Designed Corners: one private file, reviewed by the studio before customers see it.
router.get('/guides/corners', route(async (_req, res) => res.json(await cornersState())))
router.post('/guides/corners', route(async (req, res) => res.json(await saveCorners(req.body))))
router.post('/guides/corners/open', route(async (req, res) => res.json(await openCorners(req.body?.open === true))))

export default router
