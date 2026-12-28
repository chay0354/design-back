import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
const { default: app } = await import('../src/app.js')

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('checkout contact: only the signed-in customer, only from their own last paid order, never cached', async (t) => {
  const orders = { a: [{ customer_name: 'דנה לוי', phone: '0501234123', total: 540, accepted_consents: ['x'] }], b: [] }
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href)
    if (url.hostname === '127.0.0.1') return real(input, init)
    if (url.pathname.includes('/auth/v1/user')) {
      const token = new Headers(init.headers).get('authorization').replace('Bearer ', '')
      return orders[token] ? json({ id: token, email: token + '@x.y', aud: 'authenticated' }) : json({ message: 'bad' }, 401)
    }
    if (url.pathname.endsWith('/orders')) {
      assert.equal(url.searchParams.get('status'), 'eq.paid')
      return json(orders[url.searchParams.get('user_id').slice(3)])
    }
    return json([])
  })
  const http = app.listen(0, '127.0.0.1')
  await new Promise((r) => http.once('listening', r))
  t.after(() => { http.closeAllConnections(); http.close() })
  const call = (user) => real(`http://127.0.0.1:${http.address().port}/api/checkout/contact`, { headers: user ? { authorization: 'Bearer ' + user } : {} })
  assert.equal((await call('')).status, 401)
  const own = await call('a')
  assert.match(own.headers.get('cache-control'), /no-store/)
  assert.deepEqual(await own.json(), { name: 'דנה לוי', phone: '0501234123' })
  assert.deepEqual(await (await call('b')).json(), { name: '', phone: '' })
})
