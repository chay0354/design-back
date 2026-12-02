import test from 'node:test'
import assert from 'node:assert/strict'
import { classifyResponse } from '../src/lib/linkCheck.js'

const item = 'https://he.aliexpress.com/item/1005006383594034.html'
const bigPage = (extra = '') => `<html>${'x'.repeat(9000)}${extra}</html>`

test('404 and 410 are broken', () => {
  assert.equal(classifyResponse({ status: 404, finalUrl: item, originalUrl: item }).status, 'broken')
  assert.equal(classifyResponse({ status: 410, finalUrl: item, originalUrl: item }).status, 'broken')
})

test('blocks and server errors are unverified, never broken', () => {
  assert.equal(classifyResponse({ status: 403, finalUrl: item, originalUrl: item }).status, 'unverified')
  assert.equal(classifyResponse({ status: 429, finalUrl: item, originalUrl: item }).status, 'unverified')
  assert.equal(classifyResponse({ status: 503, finalUrl: item, originalUrl: item }).status, 'unverified')
  assert.equal(
    classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: '<html>captchaRecaptcha</html>' }).status,
    'unverified',
  )
})

test('removed product page is broken', () => {
  const r = classifyResponse({
    status: 200,
    finalUrl: item,
    originalUrl: item,
    html: bigPage('Sorry, this item is no longer available'),
  })
  assert.equal(r.status, 'broken')
})

test('redirect from a product to the home page is broken', () => {
  const r = classifyResponse({ status: 200, finalUrl: 'https://he.aliexpress.com/', originalUrl: item, html: bigPage() })
  assert.equal(r.status, 'broken')
})

test('normal product page is ok', () => {
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: bigPage() }).status, 'ok')
})

const i18n = '"i18nMap":{"PAGE_NOT_FOUND_NOTICE":"\u05de\u05e6\u05d8\u05e2\u05e8\u05d9\u05dd, \u05d4\u05e4\u05e8\u05d9\u05d8 \u05d0\u05d9\u05e0\u05d5 \u05d6\u05de\u05d9\u05df \u05db\u05e2\u05ea","X":"Sorry, this item is gone"}'

test('AliExpress i18n table does not make a live product look removed', () => {
  const html = bigPage(`<meta property="og:title" content="Kids shelf" />${i18n}`)
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html }).status, 'ok')
})

test('AliExpress page with an empty og:title is a removed product', () => {
  const html = bigPage(`<meta property="og:title" content="" />${i18n}`)
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html }).status, 'broken')
})

import { groupLinksByUrl, uniqueLinkCounts } from '../src/lib/linkCheck.js'

test('a link used by many packages is one entry, with its packages', () => {
  const rows = [
    { url: 'https://a', status: 'broken', problem: '404', item_name: 'מנורה', package_name: 'ספארי · חמים' },
    { url: 'https://a', status: 'broken', problem: '404', item_name: 'מנורה', package_name: 'ספארי · אפורים' },
    { url: 'https://a', status: 'broken', problem: '404', item_name: 'מנורת לילה', package_name: 'חלל · כחולים' },
    { url: 'https://b', status: 'broken', problem: 'removed', item_name: 'שטיח', package_name: 'חלל · כחולים' },
  ]
  const groups = groupLinksByUrl(rows)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].url, 'https://a')
  assert.equal(groups[0].packages.length, 3)
  assert.deepEqual(groups[0].items, ['מנורה', 'מנורת לילה'])
})

test('counts are per unique link and the worst status wins', () => {
  const counts = uniqueLinkCounts([
    { url: 'https://a', status: 'ok' },
    { url: 'https://a', status: 'broken' },
    { url: 'https://b', status: 'unverified' },
    { url: 'https://b', status: 'ok' },
    { url: 'https://c', status: 'ok' },
  ])
  assert.deepEqual(counts, { ok: 1, broken: 1, unverified: 1, total: 3 })
})

test('small legitimate store pages are not treated as blocked', async () => {
  const { isBlockedHtml } = await import('../src/scraperFetch.js')
  const small = `<html><head><title>מסגרת לתמונה | IKEA</title></head><body>${'x'.repeat(3000)}</body></html>`
  assert.equal(isBlockedHtml(small), false)
  assert.equal(isBlockedHtml(`<html><body>${'x'.repeat(3000)}</body></html>`), true)
  assert.equal(isBlockedHtml(`<title>AliExpress</title><script>var _____tmd_____=1</script>${'x'.repeat(9000)}`), true)
  assert.equal(isBlockedHtml(''), true)
})

test('a page the scraping service reports as 404 is broken, not unverified', async () => {
  const { scrapePage } = await import('../src/scraperFetch.js')
  const realFetch = globalThis.fetch
  process.env.SCRAPINGBEE_API_KEY = 'test'
  globalThis.fetch = async () => new Response('not found', { status: 404 })
  try {
    const result = await scrapePage('https://example.com/item/1.html')
    assert.equal(result.targetStatus, 404)
    assert.equal(result.attempts.length, 1)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.SCRAPINGBEE_API_KEY
  }
})

test('a store 403 through the scraping service is not reported as out of credits', async () => {
  const { scrapePage } = await import('../src/scraperFetch.js')
  const realFetch = globalThis.fetch
  process.env.SCRAPINGBEE_API_KEY = 'test'
  globalThis.fetch = async () => new Response('forbidden', { status: 403 })
  try {
    const result = await scrapePage('https://www.ikea.com/il/he/p/x/')
    assert.doesNotMatch(result.reason, /קרדיטים/)
    assert.equal(result.attempts.length, 2)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.SCRAPINGBEE_API_KEY
  }
})

test('a blocked check never overturns a link known to work', async () => {
  const { nextStatus } = await import('../src/lib/linkCheck.js')
  const unverified = { status: 'unverified' }
  assert.equal(nextStatus({ status: 'ok', last_checked_at: '2026-11-01' }, unverified), 'ok')
  assert.equal(nextStatus({ status: 'ok', last_checked_at: null }, unverified), 'unverified')
  assert.equal(nextStatus({ status: 'broken' }, unverified), 'broken')
  assert.equal(nextStatus({ status: 'ok', last_checked_at: '2026-11-01' }, { status: 'broken' }), 'broken')
  assert.equal(nextStatus({ status: 'unverified' }, { status: 'ok' }), 'ok')
})

test('a rendered AliExpress page without og:title is verified by its product name', () => {
  const html = bigPage('<title>Wooden toy shelf for kids room - AliExpress 1503</title>')
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html }).status, 'ok')
  const subject = bigPage('<script>{"subject":"Kids night lamp"}</script>')
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: subject }).status, 'ok')
})

test('email errors are explained to the admin', async () => {
  const { emailErrorReason } = await import('../src/lib/email.js')
  assert.match(emailErrorReason(403, '{"message":"The petite-dreams.com domain is not verified"}'), /לא אומת/)
  assert.match(emailErrorReason(401, ''), /RESEND_API_KEY/)
  assert.match(emailErrorReason(429, ''), /יותר מדי/)
})

test('a sold-out product is reported as out of stock, not as a dead link', () => {
  const html = bigPage('<meta property="og:title" content="Lamp"><script>{"totalAvailQuantity":0,"x":1}</script>')
  const result = classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html })
  assert.equal(result.status, 'broken')
  assert.equal(result.problem, 'אזל מהמלאי')
  const live = bigPage('<meta property="og:title" content="Lamp"><script>{"totalAvailQuantity":12}</script>')
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: live }).status, 'ok')
})

test('Israel shipping and the chosen variant are checked on live AliExpress pages', async () => {
  const { selectedSkuId } = await import('../src/lib/linkCheck.js')
  const withSku = `${item}?skuId=12000048591918557`
  const title = '<meta property="og:title" content="Lamp">'
  const ships = bigPage(`${title}<script>{"skuId":12000048591918557,"skuVal":{"availQuantity":5},"deliveryDayMin":7,"deliveryDayMax":14,"freeShipping":true}</script>`)
  const ok = classifyResponse({ status: 200, finalUrl: withSku, originalUrl: withSku, html: ships })
  assert.equal(ok.status, 'ok')
  assert.deepEqual(ok.details, { variant: 'ok', shipping: 'ok', shippingCost: 'משלוח חינם', delivery: '7–14 ימים' })

  const variantGone = bigPage(`${title}<script>{"skuId":12000048591918557,"skuVal":{"availQuantity":0}}</script>`)
  assert.equal(classifyResponse({ status: 200, finalUrl: withSku, originalUrl: withSku, html: variantGone }).problem, 'הגוון או הדגם שנבחר אינו זמין')

  const noShip = bigPage(`${title}<div>This product can't be shipped to your address</div>`)
  assert.equal(classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: noShip }).problem, 'לא זמין למשלוח לישראל')

  // Unknown shipping is not a problem by itself.
  const unknown = classifyResponse({ status: 200, finalUrl: item, originalUrl: item, html: bigPage(title) })
  assert.equal(unknown.status, 'ok')
  assert.equal(unknown.details.shipping, 'unknown')
  assert.equal(selectedSkuId('https://he.aliexpress.com/item/1.html?pdp_npi=6%40dis%21ILS%2112.91%21%21%21%2112000048591918557%21sea'), '12000048591918557')
})
