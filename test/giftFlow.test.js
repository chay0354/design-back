import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
process.env.RESEND_API_KEY = 'test'
process.env.PAYMENT_PROVIDER = 'demo'
const { default: app } = await import('../src/app.js')

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const BUYER = 'buyer@x.test'
const FAMILY = 'family@x.test'
const YEAR = 365.25 * 86400000

/** The database behind the real routes: tables in memory, answering the calls supabase-js makes. */
function fakeDb(t) {
  const tables = { petite_profiles: ['redeemer', 'other', 'third', 'admin'].map((id) => ({ id, is_admin: id === 'admin', purchased_packages: [], children: [], family: [] })) }
  const mails = []
  const rows = (name) => (tables[name] ??= [])
  const matches = (row, params) =>
    [...params].every(([key, raw]) => {
      if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(key) || key.includes('.')) return true
      const [op, ...rest] = raw.split('.')
      const value = rest.join('.')
      const own = row[key]
      if (op === 'eq') return String(own) === value
      if (op === 'neq') return String(own) !== value
      if (op === 'is') return own === undefined || own === null
      if (op === 'in') return value.slice(1, -1).split(',').map((v) => v.replace(/"/g, '')).includes(String(own))
      return true
    })
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href)
    if (url.hostname === '127.0.0.1') return real(input, init)
    if (url.hostname === 'api.resend.com') {
      mails.push(JSON.parse(init.body))
      return json({ id: 'mail' })
    }
    if (url.pathname.includes('/auth/v1/user')) {
      const id = new Headers(init.headers).get('authorization').replace('Bearer ', '')
      return json({ id, email: `${id}@x.test`, aud: 'authenticated' })
    }
    const name = url.pathname.split('/').pop()
    const method = init.method || 'GET'
    const body = init.body ? JSON.parse(init.body) : null
    if (name === 'redeem_gift_voucher') {
      // The same rule as the database function (20261228000000_gift_voucher_validity.sql).
      const v = rows('gift_vouchers').find((r) => r.id === body.p_voucher_id)
      const left = v.status === 'cancelled' || new Date(v.valid_until) < new Date() ? 0 : v.packages_count - v.packages_redeemed
      const use = Math.max(0, Math.min(left, body.p_packages))
      if (use) {
        v.packages_redeemed += use
        v.status = v.packages_redeemed >= v.packages_count ? 'redeemed' : 'partially_redeemed'
      }
      return json(use)
    }
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${rows(name).filter((r) => matches(r, url.searchParams)).length}` } })
    let found
    if (method === 'POST') {
      found = [body].flat().map((row) => {
        const base = { id: crypto.randomUUID(), created_at: new Date().toISOString() }
        if (name === 'gift_vouchers') Object.assign(base, { packages_redeemed: 0, status: 'pending_send', valid_until: new Date(Date.now() + 2 * YEAR).toISOString() })
        if (name === 'orders') base.order_number = 1000 + rows('orders').length
        const saved = { ...base, ...row }
        const key = url.searchParams.get('on_conflict')
        const old = key && rows(name).find((r) => r[key] === row[key])
        if (old) return Object.assign(old, row)
        rows(name).push(saved)
        return saved
      })
    } else {
      found = rows(name).filter((r) => matches(r, url.searchParams))
      if (method === 'PATCH') found.forEach((r) => Object.assign(r, body))
    }
    const single = (new Headers(init.headers).get('accept') || '').includes('vnd.pgrst.object')
    if (!single) return json(found)
    return found.length ? json(found[0]) : json({ code: 'PGRST116', message: 'no rows', details: 'The result contains 0 rows' }, 406)
  })
  return { tables, rows, mails, real }
}

async function start(t) {
  const db = fakeDb(t)
  const http = app.listen(0, '127.0.0.1')
  await new Promise((r) => http.once('listening', r))
  t.after(() => { http.closeAllConnections(); http.close() })
  const call = async (path, { user, body, ip } = {}) => {
    const res = await db.real(`http://127.0.0.1:${http.address().port}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', ...(ip && { 'x-real-ip': ip }), ...(user && { authorization: `Bearer ${user}` }) },
      body: body && JSON.stringify(body),
    })
    const type = res.headers.get('content-type') || ''
    return { status: res.status, type, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) }
  }
  const buy = async (packagesCount, deliveryMethod) => {
    db.mails.length = 0
    const r = await call('/api/vouchers', {
      body: {
        packagesCount, deliveryMethod, buyerEmail: BUYER, recipientEmail: FAMILY, recipientNames: 'משפחת כהן', giverName: 'הגר',
        acceptedTerms: true, acceptedConsents: ['a', 'b'],
      },
    })
    assert.equal(r.status, 201, JSON.stringify(r.data))
    return r.data
  }
  const room = (n) => ({ displayName: `ילד ${n}`, children: [{ name: `ילד ${n}`, age: 5, gender: 'boy' }], designGender: 'boy', designAge: 5, ageGroup: '3-6', ageTrack: 'child', packageId: 'pkg-1', packageName: 'חיות', theme: 'חיות', colorPreference: 'טבעי', wallDesignOption: '' })
  const order = (voucherCode, rooms, user = 'redeemer', extra = {}) =>
    call('/api/checkout/orders', {
      user,
      body: { ...extra, rooms: Array.from({ length: rooms }, (_, i) => room(i)), voucherCode, phone: extra.phone || '0501234567', fullName: 'משפחת כהן', acceptedTerms: true, acceptedConsents: ['a', 'b'] },
    })
  return { ...db, call, buy, order }
}

test('self delivery: only the buyer gets an email, with the voucher and the price', async (t) => {
  const { buy, mails, call, rows } = await start(t)
  const { voucher, delivery } = await buy(1, 'self')
  assert.deepEqual(mails.map((m) => [m.to].flat()[0]), [BUYER])
  assert.ok(mails[0].html.includes('540 ₪') && mails[0].html.includes(voucher.code))
  assert.equal(delivery.emailed, true)
  assert.equal(rows('gift_vouchers')[0].recipient_email, '')
  // Two years, and the same date in the voucher, its page and the email.
  const years = (new Date(voucher.validUntil) - Date.now()) / YEAR
  assert.ok(Math.abs(years - 2) < 0.01)
  assert.equal((await call(`/api/vouchers/${voucher.code}`)).data.validUntil, voucher.validUntil)
  // Bought as a guest: the voucher page opens by its private id.
  assert.equal((await call(`/api/vouchers/purchased/${voucher.id}`)).data.voucher.code, voucher.code)
  mails.length = 0
  await call(`/api/vouchers/purchased/${voucher.id}/resend-email`, { body: {} })
  assert.deepEqual(mails.map((m) => [m.to].flat()[0]), [BUYER])
  assert.match(mails[0].subject, /1000/)
})

test('direct delivery: the gift goes to the recipients without a price, the price only to the buyer', async (t) => {
  const { buy, mails, call } = await start(t)
  const { voucher } = await buy(3, 'email')
  const to = Object.fromEntries(mails.map((m) => [[m.to].flat()[0], m]))
  assert.deepEqual(Object.keys(to).sort(), [BUYER, FAMILY])
  assert.ok(!to[FAMILY].html.includes('₪') && !to[FAMILY].text.includes('₪') && !to[FAMILY].text.includes('1,458'))
  assert.ok(to[BUYER].html.includes('1,458 ₪'))
  const open = (await call(`/api/vouchers/${voucher.code}`)).data
  assert.ok(!JSON.stringify(open).match(/price|buyer|1458/i))
  mails.length = 0
  await call(`/api/vouchers/purchased/${voucher.id}/resend-email`, { body: {} })
  assert.deepEqual(mails.map((m) => [m.to].flat()[0]), [FAMILY])
})

test('one package: redeemed without a charge, by whoever redeems it, and never twice', async (t) => {
  const { buy, order, call, rows } = await start(t)
  const { voucher } = await buy(1, 'self')
  const first = await order(voucher.code, 1)
  assert.equal(first.status, 201, JSON.stringify(first.data))
  assert.equal(first.data.order.total, 0)
  assert.equal(rows('orders').at(-1).payment_provider, 'none')
  // The package (and with it the club) belongs to the redeemer.
  assert.equal(rows('petite_profiles')[0].purchased_packages.length, 1)
  assert.equal(rows('order_items')[0].user_id, 'redeemer')
  assert.equal(rows('order_items')[0].paid_by_voucher, true)
  assert.equal(rows('gift_vouchers')[0].status, 'redeemed')
  assert.equal((await call(`/api/vouchers/${voucher.code}`)).data.reason, 'used')
  const again = await order(voucher.code, 1, 'other')
  assert.equal(again.status, 409)
  assert.equal(rows('order_items').length, 1)
})

test('three packages: redeemed one at a time, the balance is kept, full only at the end', async (t) => {
  const { buy, order, call, rows } = await start(t)
  const { voucher } = await buy(3, 'email')
  for (const [left, status] of [[2, 'partially_redeemed'], [1, 'partially_redeemed'], [0, 'redeemed']]) {
    const r = await order(voucher.code, 1)
    assert.equal(r.status, 201)
    assert.equal(r.data.order.total, 0)
    assert.equal(rows('gift_vouchers')[0].status, status)
    const open = (await call(`/api/vouchers/${voucher.code}`)).data
    // Used up: only that, without names or a balance.
    if (left) assert.deepEqual([open.packagesRemaining, open.packagesCount, open.validUntil], [left, 3, voucher.validUntil])
    else assert.deepEqual(open, { valid: false, reason: 'used', code: voucher.code })
    const mine = (await call('/api/vouchers/mine', { user: 'redeemer' })).data.vouchers
    assert.deepEqual(mine.map((v) => v.packagesRemaining), left ? [left] : [])
    assert.deepEqual((await call('/api/vouchers/mine', { user: 'other' })).data.vouchers, [])
  }
  assert.equal((await order(voucher.code, 1)).status, 409)
})

test('a voucher with fewer packages than rooms: only the difference is paid', async (t) => {
  const { buy, order, rows } = await start(t)
  const { voucher } = await buy(1, 'self')
  // Never charged beyond the gift without the customer approving the exact sum.
  assert.equal((await order(voucher.code, 2)).status, 409)
  assert.equal((await order(voucher.code, 2, 'redeemer', { acceptedTotal: 0 })).status, 409)
  assert.equal(rows('gift_vouchers')[0].packages_redeemed, 0)
  const r = await order(voucher.code, 2, 'redeemer', { acceptedTotal: 459 })
  assert.equal(r.status, 201)
  assert.equal(r.data.order.total, 459)
  assert.equal(rows('gift_vouchers')[0].status, 'redeemed')
})

test('two orders at the same moment cannot spend the same package', async (t) => {
  const { buy, order, rows } = await start(t)
  const { voucher } = await buy(1, 'self')
  const results = await Promise.all([order(voucher.code, 1), order(voucher.code, 1, 'other')])
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409])
  assert.equal(rows('gift_vouchers')[0].packages_redeemed, 1)
})

test('expired and cancelled vouchers cannot be redeemed, also when a part is left', async (t) => {
  const { buy, order, call, rows } = await start(t)
  const { voucher } = await buy(3, 'self')
  assert.equal((await order(voucher.code, 1)).status, 201)
  const row = rows('gift_vouchers')[0]
  row.valid_until = new Date(Date.now() - 1000).toISOString()
  assert.equal((await call(`/api/vouchers/${voucher.code}`)).data.reason, 'expired')
  const late = await order(voucher.code, 1)
  assert.equal(late.status, 409)
  assert.match(JSON.stringify(late.data), /תוקף השובר הסתיים/)
  assert.deepEqual((await call('/api/vouchers/mine', { user: 'redeemer' })).data.vouchers, [])
  row.valid_until = new Date(Date.now() + YEAR).toISOString()
  row.status = 'cancelled'
  assert.equal((await call(`/api/vouchers/${voucher.code}`)).data.reason, 'cancelled')
  assert.equal((await order(voucher.code, 1)).status, 409)
  assert.equal(row.packages_redeemed, 1)
})

test('QR: only for a voucher that was issued', async (t) => {
  const { buy, call } = await start(t)
  assert.equal((await call('/api/vouchers/PD-NOPE2345/qr.png')).status, 404)
  const { voucher } = await buy(1, 'self')
  const qr = await call(`/api/vouchers/${voucher.code}/qr.png`)
  assert.equal(qr.status, 200)
  assert.equal(qr.type, 'image/png')
})

test('studio gift: free packages, one code, redeemed in parts without a charge, and cancelled when unused', async (t) => {
  const { call, order, rows, mails } = await start(t)
  const gift = (body, user = 'admin') => call('/api/admin/vouchers/studio-gift', { user, body: { packagesCount: 2, recipientNames: 'משפחת לוי', internalNote: 'בטא', ...body } })
  assert.equal((await gift({}, 'other')).status, 403)
  assert.equal((await gift({ validUntil: '2020-01-01' })).status, 400)
  const { data } = await gift({ recipientEmail: FAMILY })
  assert.equal(data.emailed, true)
  assert.deepEqual(mails.map((m) => [m.to].flat()[0]), [FAMILY])
  const code = data.voucher.code
  assert.equal(rows('orders').length, 0, 'a gift is not a sale')
  assert.equal(rows('gift_vouchers')[0].price_paid, 0)
  for (const user of ['redeemer', 'other']) {
    const r = await order(code, 1, user)
    assert.equal(r.status, 201, JSON.stringify(r.data))
    assert.equal(r.data.order.total, 0)
    assert.equal(rows('orders').at(-1).payment_provider, 'studio_gift')
  }
  assert.equal((await order(code, 1, 'third')).status, 409, 'no third redemption')
  const [row] = (await call('/api/admin/vouchers', { user: 'admin' })).data.vouchers
  assert.deepEqual([row.source, row.internalNote, row.packagesRemaining, row.redemptions.length], ['studio', 'בטא', 0, 2])
  // A code to hand over: nothing is emailed, and cancelling closes it.
  mails.length = 0
  const second = (await gift({ packagesCount: 1 })).data.voucher
  assert.equal(mails.length, 0)
  await call(`/api/admin/vouchers/${second.id}/cancel`, { user: 'admin', body: {} })
  assert.equal((await order(second.code, 1, 'third')).status, 409)
})

test('personal studio gift: only the account with that email, checked on the server, with the issuer on record', async (t) => {
  const { call, order, rows, mails } = await start(t)
  const gift = (body) => call('/api/admin/vouchers/studio-gift', { user: 'admin', body: { packagesCount: 1, recipientNames: 'נועה', ...body } })
  assert.equal((await gift({ personal: true })).status, 400, 'personal needs an address')
  const { data } = await gift({ personal: true, recipientEmail: 'Redeemer@x.test', sendEmail: false })
  assert.equal(mails.length, 0, 'the studio passes it on by itself')
  const { code } = data.voucher
  assert.deepEqual([rows('gift_vouchers')[0].bound_email, rows('gift_vouchers')[0].issued_by], ['redeemer@x.test', 'admin@x.test'])
  assert.ok(!JSON.stringify((await call(`/api/vouchers/${code}`)).data).includes('redeemer@'), 'the address is never shown')
  const quote = (user) => call('/api/checkout/quote', { user, body: { roomCount: 1, voucherCode: code } })
  assert.equal((await quote('other')).data.voucherError.code, 'personal')
  assert.equal((await quote()).data.voucherError.code, 'personal')
  assert.equal((await order(code, 1, 'other')).status, 409)
  assert.equal(rows('gift_vouchers')[0].packages_redeemed, 0)
  const mine = (await quote('redeemer')).data
  assert.deepEqual([mine.total, mine.voucher.studio], [0, true])
  assert.equal((await order(code, 1)).status, 201)
  assert.match(mails.at(-1).html, /מתנה מטעם הסטודיו/)
})

test('one press is one purchase: a repeated send returns the same voucher and the same order', async (t) => {
  const { call, order, rows, mails } = await start(t)
  const requestId = crypto.randomUUID()
  const buy = (extra) => call('/api/vouchers', { body: { requestId, packagesCount: 3, deliveryMethod: 'self', buyerEmail: BUYER, recipientNames: 'נועה', giverName: 'הגר', acceptedTerms: true, acceptedConsents: ['a', 'b'], ...extra } })
  const first = (await buy()).data
  const sent = mails.length
  const again = (await buy()).data
  assert.deepEqual([again.voucher.code, again.orderNumber], [first.voucher.code, first.orderNumber])
  assert.deepEqual([rows('gift_vouchers').length, rows('orders').length, mails.length], [1, 1, sent])
  assert.equal((await buy({ buyerEmail: 'else@x.test' })).status, 409, 'someone else cannot read it with the same id')

  const id = crypto.randomUUID()
  const one = await order(first.voucher.code, 1, 'redeemer', { requestId: id })
  const two = await order(first.voucher.code, 1, 'redeemer', { requestId: id })
  assert.deepEqual([one.status, two.status], [201, 200])
  assert.deepEqual(two.data, one.data)
  assert.equal(rows('gift_vouchers')[0].packages_redeemed, 1)
  assert.equal((await order(first.voucher.code, 1, 'other', { requestId: id })).status, 409)
})

test('guessing codes is stopped, only for whoever guesses', async (t) => {
  const { call, buy } = await start(t)
  const { voucher } = await buy(1, 'self')
  let last
  for (let i = 0; i < 17; i += 1) last = await call(`/api/vouchers/PD-NOPE${2000 + i}`, { ip: '9.9.9.9' })
  assert.equal(last.status, 429)
  assert.equal((await call(`/api/vouchers/${voucher.code}`, { ip: '9.9.9.9' })).status, 429)
  assert.equal((await call(`/api/vouchers/${voucher.code}`, { ip: '8.8.8.8' })).data.valid, true)
})

test('Petite Friends: 5% for a first purchase, then 15% once for the member, never on top of another discount', async (t) => {
  const { call, order, rows } = await start(t)
  const mine = async (user) => (await call('/api/checkout/friends', { user })).data
  assert.equal((await mine('redeemer')).code, null, 'the code opens with the first package')
  assert.equal((await order(undefined, 1)).data.order.total, 540)
  const { code } = await mine('redeemer')
  assert.match(code, /^PF-[A-Z0-9]{6}$/)
  assert.equal((await mine('redeemer')).code, code)

  // Not for the member's own purchase, by account or by phone.
  assert.equal((await order(undefined, 1, 'redeemer', { couponCode: code })).status, 409)
  assert.equal((await order(undefined, 1, 'other', { couponCode: code })).status, 409)

  const friend = await order(undefined, 2, 'other', { couponCode: code.toLowerCase(), phone: '0529999999' })
  assert.equal(friend.data.order.total, 513 + 459, '5% on the first room, the larger 15% on the second')
  assert.equal(rows('order_items').filter((i) => i.discount_type === 'friend').length, 1)
  assert.equal((await order(undefined, 1, 'other', { couponCode: code, phone: '0529999999' })).status, 409, 'first purchase only')
  assert.deepEqual([(await mine('redeemer')).available, (await mine('redeemer')).joined], [1, 1])

  const reward = await order(undefined, 1)
  assert.equal(reward.data.order.total, 459)
  assert.equal(rows('order_items').at(-1).discount_type, 'friend_reward')
  assert.equal((await mine('redeemer')).available, 0)
  assert.equal((await order(undefined, 1)).data.order.total, 513, 'used once: back to the 5% of a returning family')

  // The order that used it was cancelled: the reward returns. The friend's purchase was refunded: it closes.
  rows('orders').find((o) => o.id === reward.data.order.id).status = 'cancelled'
  assert.equal((await mine('redeemer')).available, 1)
  rows('orders').find((o) => o.id === friend.data.order.id).status = 'refunded'
  assert.equal((await mine('redeemer')).available, 0)
})
