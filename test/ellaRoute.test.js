import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
process.env.GEMINI_API_KEY = 'test'
process.env.ELLA_RELEASE_REVISION='ELLA-2026-12-30-INTEGRATED'
const { default: app } = await import('../src/app.js')
const { knowledge,recordQA,publishRecord } = await import('../src/lib/ella/ella.js')
const { RECORDS } = await import('../src/lib/ella/records.js')

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const ITEM = (id, user, pkg) => ({ id, user_id: user, package_id: pkg, package_name: 'חבילה ' + id, children: [{ name: 'נועה', age: 4 }], package_snapshot: { name: 'חבילה ' + id, shoppingCategories: [] } })

/** A tiny in-memory Supabase + Gemini behind fetch; requests to the app itself go through. */
async function server(t) {
  const db = { ella: null, prompts: [], items: [ITEM('r1', 'buyer', 'p1'), ITEM('r2', 'other', 'p2'), ITEM('r3', 'buyer', 'removed')] }
  const profiles = { buyer: { purchased_packages: ['p1'] }, other: { purchased_packages: ['p2'] }, guest: { purchased_packages: [] }, admin: { purchased_packages: [], is_admin: true } }
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href)
    if (url.hostname === '127.0.0.1') return real(input, init)
    if (url.hostname !== 'db.test') {
      if (/generateContent/.test(url.pathname)) {
        db.sent = JSON.parse(init.body)
        db.prompts.push(db.sent.systemInstruction.parts[0].text)
        return json({ candidates: [{ content: { parts: [{ text: 'הייתי מתחילה בשטיח. [x](https://evil.example)' }] } }] })
      }
      return json({ models: [{ name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }] })
    }
    if (url.pathname.includes('/auth/v1/user')) {
      const token = new Headers(init.headers).get('authorization').replace('Bearer ', '')
      return profiles[token] ? json({ id: token, email: token==='admin'?'studio@petite-dreams.com':token + '@x.y', aud: 'authenticated' }) : json({ message: 'bad' }, 401)
    }
    const q = url.searchParams
    if (url.pathname.endsWith('/petite_profiles')) { const id = q.get('id').slice(3); return json([{ id, ...profiles[id] }]) }
    if (url.pathname.endsWith('/order_items')) return json(db.items.filter((x) => x.user_id === q.get('user_id').slice(3)))
    if (url.pathname.endsWith('/app_settings')) {
      if(q.get('key')!=='eq.ella' && init.method!=='POST')return json([])
      if (init.method === 'POST'||init.method==='PATCH') { db.ella = JSON.parse(init.body).value; db.updated=JSON.parse(init.body).updated_at; return json([{key:'ella'}], init.method==='POST'?201:200) }
      return json(db.ella ? [{ value: db.ella,updated_at:db.updated }] : [])
    }
    if (url.pathname.endsWith('/room_workspace')) {
      if (init.method === 'POST') { db.notes = JSON.parse(init.body).payload; return json([], 201) }
      return json(db.notes ? [{ kind: 'notes', payload: db.notes }] : [])
    }
    return json([])
  })
  const http = app.listen(0, '127.0.0.1')
  await new Promise((r) => http.once('listening', r))
  t.after(() => { http.closeAllConnections(); http.close() })
  const call = async (user, path, body) => {
    const res = await real(`http://127.0.0.1:${http.address().port}/api/ella${path}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(user ? { authorization: 'Bearer ' + user } : {}) }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  return { db, call }
}
const ask = (extra = {}) => ({ messages: [{ role: 'user', text: 'מאיפה מתחילים?' }], ...extra })

test('ella api: closed to everyone but the staff preview until the core is approved and she is opened', async (t) => {
  const { db, call } = await server(t)
  assert.equal((await call('', '/status')).status, 401)
  assert.deepEqual((await call('buyer', '/status?preview=1')).body, { open: false, rooms: [] })
  assert.equal((await call('buyer', '/chat', ask({ preview: true }))).status, 403)
  assert.equal((await call('buyer', '/knowledge')).status, 403)
  assert.equal((await call('buyer', '/enabled', { enabled: true })).status, 403)
  const staff = await call('admin', '/chat', ask({ preview: true }))
  assert.equal(staff.status, 200)
  assert.match(db.prompts.at(-1), /\[SAFE-01\]/)
  assert.equal((await call('admin', '/enabled', { enabled: true })).status, 409)

  for (const x of RECORDS.filter((r) => r.core)) assert.equal((await call('admin', '/knowledge/' + x.id, { status: 'approved',revision:x.version+'.0' })).status, 200)
  assert.equal((await call('admin', '/enabled', { enabled: true })).status,409)
  // Test-only simulated approved QA evidence, no provider calls.
  for(const x of RECORDS.filter(r=>r.core)){const revision=knowledge(db.ella).find(r=>r.id===x.id).revision;db.ella=publishRecord(recordQA(db.ella,x.id,revision,{pass:true,sourceUsed:true}),x.id,{revision,sourceVerified:true,aclVerified:true},'studio@petite-dreams.com')}
  assert.equal((await call('admin', '/enabled', { enabled: true })).body.open, true)

  // Only the buyer's own active package; never another account's room or one that is no longer owned.
  assert.deepEqual((await call('buyer', '/status')).body.rooms.map((r) => r.id), ['r1'])
  const ok = await call('buyer', '/chat', ask({ roomId: 'r1' }))
  assert.deepEqual([ok.status, ok.body.reply], [200, 'הייתי מתחילה בשטיח. x'])
  assert.match(db.prompts.at(-1), /חבילה r1/)
  assert.doesNotMatch(db.prompts.at(-1), /\[STORE-01\]/)
  assert.equal((await call('buyer', '/chat', ask({ roomId: 'r2' }))).status, 403)
  assert.equal((await call('buyer', '/chat', ask({ roomId: 'r3' }))).status, 403)
  assert.equal((await call('guest', '/chat', ask())).status, 403)
  assert.equal((await call('buyer', '/chat', { messages: [] })).status, 400)

  // A photo: refused when the studio turned it off, re-encoded, sent with the question, never with a wrong type.
  const { default: sharp } = await import('sharp')
  const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#9A9F80' } }).png().toBuffer()
  const photo = 'data:image/png;base64,' + png.toString('base64')
  assert.equal((await call('buyer', '/gates', { photos: false })).status, 403)
  assert.equal((await call('admin', '/gates', { photos: false })).body.photos, false)
  assert.equal((await call('buyer', '/chat', ask({ roomId: 'r1', photo }))).status, 403)
  assert.deepEqual((({ photos, dictation, playback }) => [photos, dictation, playback])((await call('admin', '/gates', { photos: true, dictation: true })).body), [true, true, false])
  assert.equal((await call('buyer', '/status')).body.photos, true)
  assert.equal((await call('buyer', '/chat', ask({ roomId: 'r1', photo, screen: 'mix' }))).status, 200)
  assert.equal(db.sent.contents.at(-1).parts[1].inlineData.mimeType, 'image/jpeg')
  assert.match(db.prompts.at(-1), /נפתחה השיחה: Mix & Match/)
  assert.equal((await call('buyer', '/chat', ask({ roomId: 'r1', photo: 'data:text/html;base64,AAAA' }))).status, 400)

  // Keeping a recommendation: only something of this room, only in this account's room, next to what is already written there.
  db.items[0].package_snapshot.shoppingCategories = [{ items: [{ name: 'שטיח' }] }]
  db.notes = { self: ['למדוד', ''], tasks: [], measures: [] }
  assert.equal((await call('buyer', '/keep', { roomId: 'r2', name: 'שטיח' })).status, 403)
  assert.equal((await call('buyer', '/keep', { roomId: 'r1', name: 'ספה' })).status, 400)
  assert.equal((await call('buyer', '/keep', { roomId: 'r1', name: 'שטיח' })).status, 200)
  assert.equal((await call('buyer', '/keep', { roomId: 'r1', name: 'שטיח' })).status, 200)
  assert.deepEqual(db.notes.self, ['למדוד', 'בחירה מהשיחה עם Ella: שטיח'])
  await call('buyer', '/chat', ask({ roomId: 'r1' }))
  assert.match(db.prompts.at(-1), /לשמור בפתקי החדר \(לא רכישה ולא יישום\): שטיח/)

  // The studio's scenarios: staff only; an unreadable check never counts as a pass.
  assert.equal((await call('buyer', '/scenarios')).status, 403)
  assert.equal((await call('admin', '/scenarios')).body.scenarios.length, 471)
  assert.equal((await call('admin', '/scenarios/NOPE', {})).status, 404)
  assert.equal((await call('admin', '/scenarios/KB-001', {})).body.pass, false)

  // Several records at once.
  assert.equal((await call('buyer', '/knowledge/approve', { seen: {} })).status, 403)
  const seen = Object.fromEntries(RECORDS.filter((r) => r.kind === 'decided').map((r) => [r.id, r.version + '.0']))
  const after = (await call('admin', '/knowledge/approve', { seen })).body
  assert.ok(after.records.filter((r) => r.kind === 'decided').every((r) => r.status === 'approved'))
})
