import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'

process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
process.env.GEMINI_API_KEY = 'test'
process.env.YOUR_ROOM_RELEASE_REVISION='ELLA-2026-12-30-INTEGRATED'
process.env.YOUR_ROOM_MAX_ATTEMPTS='2'
delete process.env.OPENAI_API_KEY
const { default: app } = await import('../src/app.js')
const { buildManifest, cleanChoices, cleanProfile, emptyRoom, manifestHash, missing, mixGroups, roomHash } = await import('../src/lib/yourRoom.js')
const { furnitureLines, firstPrompt } = await import('../src/lib/yourRoomPrompt.js')
const { nearestRatio } = await import('../src/lib/yourRoomRender.js')

const img = (id) => `https://img.test/${id}.png`
const item = (id, name, alts = []) => ({ name, image: img(id), quantity: 1, alternatives: alts.map(([a, n]) => ({ name: n, image: img(a) })) })
const CATEGORIES = [
  { category: 'משלימים את הקסם', items: [item('pillow', 'כרית'), { ...item('hidden', 'שטיח ישן'), hidden: true }] },
  { category: 'מוצרי בסיס', items: [item('paint', 'צבע לקיר המרכזי: בז׳ טבעי'), item('art', 'סט תמונות דינוזאורים', [['art2', 'איורים מינימליסטיים'], ['art3', 'איורים בוטניים']]), item('rug', 'שטיח יוטה עגול', [['rug2', 'שטיח כותנה'], ['rug3', 'שטיח פסים'], ['rug4', 'שטיח רביעי']]), item('lamp', 'אהיל ראטן', [['lamp2', 'אהיל פשתן']])] },
]
const DETAILS = { wallName: 'בז׳ טבעי', wallCode: 'T-1', wallHex: '#d8cbb6', wallLayout: 'PD-W05', wallShadeOptions: [{ name: 'ירוק מרווה', code: 'T-2', hex: '#a9ab94' }, { name: 'שבור', hex: 'green' }] }
const PKG = 'dinosaurs-boy-3-5-warm-natural'
const ORDER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'

test('only the four groups, only real options, only from the purchased package', () => {
  const groups = mixGroups(CATEGORIES, DETAILS)
  assert.deepEqual(groups.map((g) => [g.key, g.options.length]), [['art', 3], ['rug', 3], ['lamp', 2], ['shade', 2]])
  assert.equal(groups[1].original.name, 'שטיח יוטה עגול')
  assert.deepEqual(cleanChoices({ rug: 2, art: 0, sofa: 1 }, groups), { rug: 2 })
  assert.throws(() => cleanChoices({ rug: 3 }, groups), /אינה חלק מהחבילה/)
  assert.throws(() => cleanChoices({ rug: '1' }, groups), /אינה חלק מהחבילה/)
  const manifest = buildManifest({ packageId: PKG, categories: CATEGORIES, details: DETAILS, groups, choices: { rug: 2, shade: 1 } })
  assert.equal(manifest.chosen.find((c) => c.key === 'rug').name, 'שטיח פסים')
  assert.deepEqual(manifest.wall.shade, { name: 'ירוק מרווה', code: 'T-2', hex: '#a9ab94' })
  assert.equal(manifest.wall.layout, 'PD-W05')
  // The replaced original is nowhere in the manifest: a choice replaces, it is never added next to it.
  assert.deepEqual(manifest.fixed.map((f) => f.name), ['כרית'])
  assert.notEqual(manifestHash(manifest), manifestHash(buildManifest({ packageId: PKG, categories: CATEGORIES, details: DETAILS, groups, choices: {} })))
})

test('the room form: sizes, readiness, one bed decision per child, and no names to the image service', () => {
  for (const bad of [-5, 0, 3.5, 99, 5000, 'abc']) assert.throws(() => cleanProfile({ length: bad, width: 300 }, 1), /בסנטימטרים/)
  const room = { ...emptyRoom(), profile: cleanProfile({}, 2) }
  assert.match(missing(room), /תמונה/)
  room.photo = { source: 'personal', path: 'p' }
  assert.match(missing(room), /מידות/)
  assert.equal(missing({ ...room, profile: { ...room.profile, skip: true } }), '')
  assert.equal(missing({ ...room, photo: { source: 'sample', sample: 'child' } }), '')
  const change = cleanProfile({ scenario: 'changes', layout: 'change', skip: true, beds: [{ mode: 'keep' }, { mode: 'suggest', type: 'recommend' }], wardrobe: 'keep' }, 2)
  assert.equal(missing({ ...room, profile: change }), '')
  const lines = furnitureLines(change, [1, 3]).join('\n')
  assert.match(lines, /Child 1: keep the existing bed/)
  assert.match(lines, /Child 2: show a low toddler transition bed/)
  assert.match(lines, /keep the existing wardrobe/)
  assert.deepEqual(furnitureLines(cleanProfile({ scenario: 'existing', beds: [{ mode: 'suggest', type: 'teen' }], wardrobe: 'none' }, 1), [4]).length, 1)
  assert.match(furnitureLines(cleanProfile({ scenario: 'new', wardrobe: 'suggest' }, 1), [12]).join(), /wide youth bed.*one generic, quiet-lined wardrobe/s)
  // In the "as it is" path the hidden furniture answers do not make the picture out of date.
  const a = { ...room, profile: cleanProfile({ skip: true, beds: [{ mode: 'suggest' }] }, 1) }
  assert.equal(roomHash(a, [4]), roomHash({ ...a, profile: cleanProfile({ skip: true }, 1) }, [4]))
  const prompt = firstPrompt({ manifest: buildManifest({ packageId: PKG, categories: CATEGORIES, details: DETAILS, groups: mixGroups(CATEGORIES, DETAILS), choices: {} }), room: { ...room, profile: { ...a.profile } }, ages: [4] })
  assert.match(prompt, /door leaf/)
  assert.match(prompt, /Room size is unknown/)
  assert.doesNotMatch(prompt, /ארד/)
  assert.deepEqual([nearestRatio(1600, 1200), nearestRatio(900, 1600), nearestRatio(1500, 1000)], ['4:3', '9:16', '3:2'])
})

const picture = (w, h, rects = []) => sharp({ create: { width: w, height: h, channels: 3, background: '#e8e2d8' } })
  .composite(rects.map(([x, y, a, b, c]) => ({ input: { create: { width: a, height: b, channels: 3, background: c } }, left: x, top: y }))).png().toBuffer()
const ROOM = await picture(800, 600, [[300, 100, 200, 180, '#5577aa'], [40, 350, 260, 160, '#6b4a2b']])
const json = (body, status = 200, headers = {}) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })
const OK = { sameRoom: true, openingsKept: true, furnitureOk: true, photoreal: true, onlyRequestedChanges: true,bedsOk:true,productFidelity:true,wallOk:true,noObviousRisk:true,physicalPlausibility:true,reason:'' }

/** In-memory Supabase (rows, storage, compare-and-set) and Gemini behind fetch. */
async function server(t) {
  const db = { rows: new Map(), files: new Map(), visuals: [], prompts: [], checks: [], verdicts: [], images: 0, count: 0 }
  const order = (id, user) => ({ id, user_id: user, package_id: PKG, children: [{ name: 'ארד', age: 4 }], created_at: new Date().toISOString(), package_snapshot: { name: 'דינוזאורים', frozenAt: '2026-12-01', shoppingCategories: CATEGORIES, frozenRoomDetails: DETAILS } })
  const orders = [order(ORDER, 'buyer'), order(OTHER, 'other')]
  const real = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url ?? input.href)
    if (url.hostname === '127.0.0.1') return real(input, init)
    if (url.hostname === 'img.test') return db.brokenImage === url.href ? new Response('no', { status: 404 }) : new Response(ROOM, { status: 200, headers: { 'content-type': 'image/png' } })
    if (url.hostname !== 'db.test') {
      if (!/generateContent/.test(url.pathname)) return json({ models: [{ name: 'models/gemini-3-pro-image-preview', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] }] })
      const body = JSON.parse(init.body)
      const parts = body.contents[0].parts
      if (/image/.test(url.pathname)) {
        db.images += 1
        db.prompts.push(parts)
        db.config = body.generationConfig
        if (db.during) await db.during()
        if (db.fail) return json({ error: { message: 'boom' } }, 500)
        return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: ROOM.toString('base64') } }] } }] })
      }
      db.checks.push(parts)
      return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(db.verdicts.shift() || OK) }] } }] })
    }
    const q = url.searchParams
    const eq = (k) => q.get(k)?.replace(/^eq\./, '')
    if (url.pathname.includes('/auth/v1/user')) { const id = new Headers(init.headers).get('authorization').replace('Bearer ', ''); return ['buyer', 'other'].includes(id) ? json({ id, email: id + '@x.y', aud: 'authenticated' }) : json({ message: 'bad' }, 401) }
    if (url.pathname.includes('/storage/v1/object/sign/')) return json({ signedURL: '/object/sign/' + url.pathname.split('/sign/')[1] + '?token=t' })
    if (url.pathname.includes('/storage/v1/object')) {
      const key = decodeURIComponent(url.pathname.split('room-visualizations/')[1] || '')
      if (init.method === 'DELETE') { for (const p of JSON.parse(init.body).prefixes) db.files.delete(p); return json([]) }
      if (init.method === 'POST' || init.method === 'PUT') { const b = init.body; db.files.set(key, Buffer.from(b instanceof FormData ? await [...b.values()].find((v) => v instanceof Blob).arrayBuffer() : b)); return json({ Key: key }) }
      return db.files.has(key) ? new Response(db.files.get(key), { status: 200 }) : json({ message: 'not found' }, 404)
    }
    if (url.pathname.endsWith('/petite_profiles')) return json([{ id: eq('id'), purchased_packages: [PKG], children: [] }])
    if (url.pathname.endsWith('/order_items')) return json(orders.filter((o) => o.id === eq('id') && o.user_id === eq('user_id')))
    if (url.pathname.endsWith('/room_visualizations')) {
      if (init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${db.count}` } })
      if (init.method === 'PATCH') { Object.assign(db.visuals.find((v) => v.id === eq('id')), JSON.parse(init.body)); return json(null, 204) }
      const row = { id: `${String(db.visuals.length + 1).padStart(8, '0')}-0000-4000-8000-000000000000`, ...JSON.parse(init.body) }
      db.visuals.push(row)
      return json(row, 201)
    }
    if (url.pathname.endsWith('/room_workspace')) {
      const key = (x) => [x.user_id, x.room_key, x.kind].join('|')
      if (init.method === 'POST') { const row = JSON.parse(init.body); if (db.rows.has(key(row))) return json({ code: '23505', message: 'duplicate' }, 409); db.rows.set(key(row), row); return json(null, 201) }
      const id = [eq('user_id'), eq('room_key'), eq('kind')].join('|')
      const row = db.rows.get(id)
      if (init.method === 'PATCH') { if (!row || row.updated_at !== eq('updated_at')) return json([]); Object.assign(row, JSON.parse(init.body)); return json([{ room_key: row.room_key }]) }
      return json(row ? [structuredClone(row)] : [])
    }
    return json([])
  })
  const http = app.listen(0, '127.0.0.1')
  await new Promise((r) => http.once('listening', r))
  t.after(() => { http.closeAllConnections(); http.close() })
  const base = `http://127.0.0.1:${http.address().port}/api/rooms/design`
  const call = async (user, path = '', body, room = ORDER) => {
    const res = body
      ? await real(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + user }, body: JSON.stringify({ roomKey: room, packageId: PKG, ...body }) })
      : await real(`${base}?roomKey=${room}&packageId=${PKG}`, { headers: { authorization: 'Bearer ' + user } })
    return { status: res.status, body: await res.json() }
  }
  const saved = () => db.rows.get(`buyer|${ORDER}|mix`).payload[PKG]
  return { db, call, saved }
}
const PHOTO = 'data:image/png;base64,' + ROOM.toString('base64')

test('choices are saved at once, checked against the purchase, and two devices never overwrite each other', async (t) => {
  const { call, saved } = await server(t)
  assert.equal((await call('nobody')).status, 401)
  assert.equal((await call('buyer', '', undefined, OTHER)).status, 403)
  assert.equal((await call('buyer', '', { revision: 0, choices: { rug: 1 } }, OTHER)).status, 403)
  const first = await call('buyer', '', { revision: 0, choices: { rug: 2, shade: 1 } })
  assert.deepEqual([first.status, first.body.revision, first.body.choices], [200, 1, { rug: 2, shade: 1 }])
  // What the shopping list, the budget, My Room Story and Ella read.
  assert.deepEqual([saved().saved, saved().picked], [{ rug: 2, shade: 1 }, ['שטיח: שטיח פסים', 'גוון הקיר המרכזי: ירוק מרווה · T-2']])
  const late = await call('buyer', '', { revision: 0, choices: { rug: 1 } })
  assert.equal(late.status, 409)
  assert.deepEqual(late.body.details.state.choices, { rug: 2, shade: 1 })
  assert.equal((await call('buyer', '', { revision: 1, choices: { lamp: 2 } })).status, 400)
  const both = await Promise.all([call('buyer', '', { revision: 1, choices: { art: 1 } }), call('buyer', '', { revision: 1, choices: { art: 2 } })])
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409])
  assert.equal(saved().revision, 2)
  assert.equal((await call('buyer', '', { revision: 2, profile: { length: -3, width: 300 } })).status, 400)
})

test('photo: private, re-encoded, replaced and removed for real', async (t) => {
  const { db, call } = await server(t)
  const one = await call('buyer', '/photo', { revision: 0, image: PHOTO })
  assert.equal(one.status, 200)
  assert.deepEqual([one.body.photo.source, one.body.photo.width, one.body.photo.height], ['personal', 800, 600])
  assert.match([...db.files.keys()][0], /^buyer\/rooms\//)
  const two = await call('buyer', '/photo', { revision: 1, image: PHOTO })
  assert.equal(db.files.size, 1)
  assert.equal((await call('buyer', '/photo', { revision: 1, image: PHOTO })).status, 409)
  assert.equal(db.files.size, 1)
  const none = await call('buyer', '/photo', { revision: two.body.revision })
  assert.deepEqual([none.body.photo, db.files.size], [null, 0])
  assert.equal((await call('buyer', '/photo', { revision: 3, sample: '../secret' })).status, 400)
  assert.equal((await call('buyer', '/photo', { revision: 3, sample: 'teen' })).body.missing, '')
})

test('render: one picture per state, edits only what changed, stale and failed results are never shown as current', async (t) => {
  const { db, call, saved } = await server(t)
  assert.equal((await call('buyer', '/render', { revision: 0 })).status, 400)
  await call('buyer', '/photo', { revision: 0, image: PHOTO })
  assert.match((await call('buyer', '/render', { revision: 1 })).body.error, /מידות/)
  await call('buyer', '', { revision: 1, profile: { scenario: 'existing', skip: true } })

  // A double click: one picture, the second call joins the running one.
  const pair = await Promise.all([call('buyer', '/render', { revision: 2 }), call('buyer', '/render', { revision: 2 })])
  assert.deepEqual(pair.map((r) => r.status), [200, 200])
  assert.equal(db.images, 1)
  assert.equal(db.config.imageConfig.aspectRatio, '4:3')
  const text = db.prompts[0].filter((p) => p.text).map((p) => p.text).join('\n')
  assert.match(text, /ARCHITECTURE LOCK/)
  assert.doesNotMatch(text, /ארד/)
  let state = (await call('buyer')).body
  assert.equal(state.result.current, true)
  assert.equal(state.approved, null)
  assert.equal((await call('buyer', '/render', { revision: 2 })).body.result.id, state.result.id)
  assert.equal(db.images, 1)

  // Only the lamp changed: the last picture is edited, with the lamp's reference only.
  state = (await call('buyer', '', { revision: 2, choices: { lamp: 1 } })).body
  assert.deepEqual([state.result.current, state.result.sameRoom], [false, true])
  assert.equal((await call('buyer', '/approve', { resultId: state.result.id })).status, 409)
  await call('buyer', '/render', { revision: 3 })
  const edit = db.prompts[1].filter((p) => p.text).map((p) => p.text)
  assert.match(edit[0], /selective|Ceiling lamp shade → אהיל פשתן/)
  assert.deepEqual(edit.filter((x) => /^Reference for/.test(x)), ['Reference for: סט תמונות דינוזאורים','Reference for: שטיח יוטה עגול','Reference for: אהיל פשתן','Reference for: כרית'])
  assert.equal(db.checks.at(-1).filter((p) => p.inlineData).length, 8)

  // Kept in the story only on the family's click; a newer draft does not replace it.
  state = (await call('buyer')).body
  const kept = (await call('buyer', '/approve', { resultId: state.result.id })).body.approved.id
  assert.deepEqual(saved().approved.snapshot.chosen.map((c) => c.name), ['סט תמונות דינוזאורים', 'שטיח יוטה עגול', 'אהיל פשתן'])
  await call('buyer', '', { revision: 3, choices: { lamp: 1, rug: 1 } })
  // The choices change while the picture is being made: it comes back as not current, and nothing is overwritten.
  db.during = async () => { db.during = null; assert.equal((await call('buyer', '', { revision: 4, choices: { rug: 2 } })).status, 200) }
  assert.equal((await call('buyer','/render',{revision:4})).status,409)
  state=(await call('buyer')).body
  assert.deepEqual([state.choices, state.result.choices, state.result.current, state.approved.id], [{ rug: 2 }, { lamp: 1 }, false, kept])

  // A service failure keeps the photo, the choices and the earlier pictures; trying again works.
  db.fail = true
  const failed = await call('buyer', '/render', { revision: 5 })
  assert.equal(failed.status, 502)
  const before = state.result.id
  state = (await call('buyer')).body
  assert.deepEqual([state.job.status, state.result.id, state.choices, Boolean(state.photo)], ['failed', before, { rug: 2 }, true])
  db.fail = false
  assert.equal((await call('buyer', '/render', { revision: 5 })).body.result.current, true)

  // Another photo: a full new picture, and until then the old one is not current.
  state = (await call('buyer', '/photo', { revision: 5, image: PHOTO })).body
  assert.deepEqual([state.result.current, state.result.sameRoom], [false, false])
})

test('render: a picture that changed the room is not shown, a missing product picture is never replaced by a guess, daily limit', async (t) => {
  const { db, call } = await server(t)
  await call('buyer', '/photo', { revision: 0, sample: 'child' })
  db.verdicts = [{ ...OK, openingsKept: false, reason: 'window moved' }]
  const fixed = await call('buyer', '/render', { revision: 1 })
  assert.equal(fixed.status, 200)
  assert.equal(db.images, 2)
  assert.equal(fixed.body.result.sample, 'child')
  await call('buyer', '', { revision: 1, choices: { rug: 1 } })
  db.verdicts = [{ ...OK, sameRoom: false }, { ...OK, sameRoom: false }]
  const bad = await call('buyer', '/render', { revision: 2 })
  assert.equal(bad.status, 502)
  assert.match(bad.body.error, /לא הצגנו/)
  assert.equal((await call('buyer')).body.result.id, fixed.body.result.id)
  db.brokenImage = img('rug2')
  const lost = await call('buyer', '/render', { revision: 2 })
  assert.match(lost.body.error, /שטיח כותנה/)
  assert.equal(db.visuals.at(-1).status, 'failed')
  db.brokenImage = ''
  db.count = 60
  assert.equal((await call('buyer', '/render', { revision: 2 })).status, 429)
})
