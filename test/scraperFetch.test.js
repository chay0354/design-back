import test from 'node:test'
import assert from 'node:assert/strict'
import { scrapePage } from '../src/scraperFetch.js'

const realFetch = globalThis.fetch
const page = (body) => `<html>${'x'.repeat(9000)}${body}</html>`

function withFetch(handler, fn) {
  return async () => {
    const calls = []
    globalThis.fetch = async (url, opts) => {
      calls.push(new URL(url))
      return handler(new URL(url), opts, calls.length)
    }
    process.env.SCRAPINGBEE_API_KEY = 'test-key'
    try {
      await fn(calls)
    } finally {
      globalThis.fetch = realFetch
      delete process.env.SCRAPINGBEE_API_KEY
    }
  }
}

test('no key configured: says so', async () => {
  delete process.env.SCRAPINGBEE_API_KEY
  const r = await scrapePage('https://he.aliexpress.com/item/1.html')
  assert.equal(r.html, null)
  assert.match(r.reason, /לא מוגדר/)
})

test(
  'credit problem: stops without a stealth retry and explains',
  withFetch(() => new Response('{"message":"No more credit available"}', { status: 401 }), async (calls) => {
    const r = await scrapePage('https://he.aliexpress.com/item/1.html')
    assert.equal(r.html, null)
    assert.match(r.reason, /קרדיטים/)
    assert.equal(calls.length, 1)
  }),
)

test(
  'blocked in premium mode: retries in stealth mode and succeeds',
  withFetch(
    (url) =>
      url.searchParams.get('stealth_proxy') === 'true'
        ? new Response(page('<meta property="og:title" content="Lamp">'), { status: 200 })
        : new Response('<script>_____tmd_____/punish</script>', { status: 200 }),
    async (calls) => {
      const r = await scrapePage('https://he.aliexpress.com/item/1.html')
      assert.ok(r.html?.includes('Lamp'))
      assert.equal(calls.length, 2)
      assert.equal(calls[1].searchParams.get('render_js'), 'true')
    },
  ),
)

test(
  'a hanging request ends at the time limit instead of hanging the check',
  withFetch(
    (_url, opts) =>
      new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' })))
        opts.signal.dispatchEvent(new Event('abort'))
      }),
    async () => {
      const r = await scrapePage('https://he.aliexpress.com/item/1.html')
      assert.equal(r.html, null)
      assert.equal(r.attempts.length, 2)
      assert.ok(r.attempts.every((a) => a.reason === 'פג הזמן'))
    },
  ),
)
