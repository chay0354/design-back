import test from 'node:test'
import assert from 'node:assert/strict'
import { findObjects, isAliexpressUrl, signParams } from '../src/lib/affiliate/aliexpress.js'
import { convertLinks } from '../src/lib/affiliate/index.js'

test('requests are signed over the sorted parameters', () => {
  const sig = signParams({ method: 'm', app_key: '1', timestamp: '2' }, 'secret')
  assert.match(sig, /^[0-9A-F]{64}$/)
  assert.equal(sig, signParams({ timestamp: '2', app_key: '1', method: 'm' }, 'secret'))
})

test('nested results are found in the response', () => {
  const json = { r: { resp_result: { result: { promotion_links: { promotion_link: [{ promotion_link: 'https://s.click/x', source_value: 'https://a/1' }] } } } } }
  assert.equal(findObjects(json, ['promotion_link', 'source_value']).length, 1)
})

test('without keys nothing is converted, and other suppliers are marked as not connected', async () => {
  delete process.env.ALIEXPRESS_APP_KEY
  const results = await convertLinks(['https://he.aliexpress.com/item/1.html', 'https://www.ikea.com/il/he/p/x-12345678/'])
  assert.equal(results[0].status, 'not_configured')
  assert.equal(results[1].status, 'no_program')
  assert.ok(isAliexpressUrl('https://s.click.aliexpress.com/e/_abc'))
})

test('links the API did not return are not eligible; returned ones are converted', async () => {
  Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'k', ALIEXPRESS_APP_SECRET: 's', ALIEXPRESS_TRACKING_ID: 't' })
  const realFetch = globalThis.fetch
  let body = ''
  globalThis.fetch = async (_url, init) => {
    body = String(init.body)
    return new Response(JSON.stringify({ aliexpress_affiliate_link_generate_response: { resp_result: { resp_code: 200, result: { promotion_links: { promotion_link: [{ promotion_link: 'https://s.click.aliexpress.com/e/_aff', source_value: 'https://he.aliexpress.com/item/1.html' }] } } } } }))
  }
  try {
    const [ok, no] = await convertLinks(['https://he.aliexpress.com/item/1.html', 'https://he.aliexpress.com/item/2.html'])
    assert.equal(ok.status, 'converted')
    assert.equal(ok.affiliateLink, 'https://s.click.aliexpress.com/e/_aff')
    assert.equal(no.status, 'not_eligible')
    assert.match(body, /tracking_id=t/)
    assert.match(body, /method=aliexpress.affiliate.link.generate/)
  } finally {
    globalThis.fetch = realFetch
    for (const k of ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET', 'ALIEXPRESS_TRACKING_ID']) delete process.env[k]
  }
})

test('bulk conversion skips links already converted for this account and retries failures on request', async () => {
  const { needsAffiliate } = await import('../src/lib/affiliate/index.js')
  process.env.ALIEXPRESS_TRACKING_ID = 'mine'
  const link = 'https://he.aliexpress.com/item/1.html'
  assert.equal(needsAffiliate({ link }), true, 'never converted')
  assert.equal(needsAffiliate({ link, affiliateFor: link, affiliateStatus: 'converted', affiliateTrackingId: 'mine' }), false)
  assert.equal(needsAffiliate({ link, affiliateFor: link, affiliateStatus: 'converted', affiliateTrackingId: 'other' }), true, 'another account')
  assert.equal(needsAffiliate({ link, affiliateFor: 'https://old', affiliateStatus: 'converted', affiliateTrackingId: 'mine' }), true, 'link changed')
  assert.equal(needsAffiliate({ link, affiliateFor: link, affiliateStatus: 'error' }), false)
  assert.equal(needsAffiliate({ link, affiliateFor: link, affiliateStatus: 'error' }, { retryFailed: true }), true)
  assert.equal(needsAffiliate({ link, affiliateFor: link, affiliateStatus: 'not_eligible' }, { retryFailed: true }), false)
  delete process.env.ALIEXPRESS_TRACKING_ID
})

test('many links are split into batches of 50 per API call', async () => {
  const { generateAliexpressLinks } = await import('../src/lib/affiliate/aliexpress.js')
  Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'k', ALIEXPRESS_APP_SECRET: 's', ALIEXPRESS_TRACKING_ID: 't' })
  const realFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (_url, init) => {
    const values = new URLSearchParams(String(init.body)).get('source_values').split(',')
    calls.push(values.length)
    return new Response(JSON.stringify({ r: { promotion_links: { promotion_link: values.map((v) => ({ promotion_link: `${v}#aff`, source_value: v })) } } }))
  }
  try {
    const urls = Array.from({ length: 120 }, (_, i) => `https://he.aliexpress.com/item/${i}.html`)
    const links = await generateAliexpressLinks(urls)
    assert.deepEqual(calls, [50, 50, 20])
    assert.equal(links.size, 120)
  } finally {
    globalThis.fetch = realFetch
    for (const k of ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET', 'ALIEXPRESS_TRACKING_ID']) delete process.env[k]
  }
})
