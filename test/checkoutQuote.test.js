import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
const { default: app } = await import('../src/app.js')

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const ROOM = '55555555-5555-4555-8555-555555555555'

test('quote: 15 / 10 / 5 are decided on the server; a gift buyer without a package pays the full price', async (t) => {
  // user → kinds of their paid orders
  const users = { newbie: [], gifter: ['gift_voucher'], member: ['packages', 'gift_voucher'] }
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href)
    if (url.hostname === '127.0.0.1') return real(input, init)
    if (url.pathname.includes('/auth/v1/user')) {
      const id = new Headers(init.headers).get('authorization').replace('Bearer ', '')
      return json({ id, email: id + '@x.y', aud: 'authenticated' })
    }
    if (url.pathname.endsWith('/orders')) {
      const kind = url.searchParams.get('kind')?.slice(3)
      const count = users[url.searchParams.get('user_id').slice(3)].filter((k) => !kind || k === kind).length
      return new Response(null, { status: 200, headers: { 'content-range': `*/${count}` } })
    }
    if (url.pathname.endsWith('/petite_rooms')) return json(url.searchParams.get('user_id') === 'eq.member' ? [{ id: ROOM }] : [])
    return json([])
  })
  const http = app.listen(0, '127.0.0.1')
  await new Promise((r) => http.once('listening', r))
  t.after(() => { http.closeAllConnections(); http.close() })
  const total = async (user, body) =>
    (await (await real(`http://127.0.0.1:${http.address().port}/api/checkout/quote`, { method: 'POST', headers: { 'content-type': 'application/json', ...(user && { authorization: 'Bearer ' + user }) }, body: JSON.stringify(body) })).json()).total
  assert.equal(await total('', { roomCount: 1 }), 540)
  assert.equal(await total('newbie', { roomCount: 2 }), 540 + 459)
  assert.equal(await total('gifter', { roomCount: 1 }), 540)
  assert.equal(await total('member', { roomCount: 1 }), 513)
  assert.equal(await total('member', { roomCount: 1, roomIds: [ROOM] }), 486)
  // Someone else's room id gives nothing; a price sent by the browser is ignored.
  assert.equal(await total('newbie', { roomCount: 1, roomIds: [ROOM], total: 1, discountPercent: 90 }), 540)
})
