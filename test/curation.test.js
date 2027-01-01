import test from 'node:test'
import assert from 'node:assert/strict'

// A small stand-in for the settings table: the real client and the real compare-and-swap code run against it.
process.env.SUPABASE_URL = 'https://db.test'
process.env.SUPABASE_SECRET_KEYS = JSON.stringify({ default: 'sb_secret_test' })
process.env.SUPABASE_PUBLISHABLE_KEYS = JSON.stringify({ default: 'sb_publishable_test' })
for (const k of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ALIEXPRESS_APP_KEY']) delete process.env[k]
const rows = new Map()
globalThis.fetch = async (input, init = {}) => {
  const req = input instanceof Request ? input : null
  const url = new URL(req ? req.url : input)
  const method = init.method || req?.method || 'GET'
  const headers = new Headers(init.headers || req?.headers)
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  if (!url.href.startsWith('https://db.test/rest/v1/app_settings')) return json([])
  const eq = (k) => url.searchParams.get(k)?.replace(/^eq\./, '')
  const one = (r) => (/pgrst\.object/.test(headers.get('accept') || '') ? (r ? json(r) : json({ code: 'PGRST116', details: 'The result contains 0 rows', message: '0 rows' }, 406)) : json(r ? [r] : []))
  const body = init.body ? JSON.parse(init.body) : null
  if (method === 'GET') return one(rows.get(eq('key')))
  if (method === 'POST') { if (rows.has(body.key)) return json({ code: '23505', message: 'dup' }, 409); rows.set(body.key, body); return one(body) }
  const old = rows.get(eq('key'))
  const revision = eq('value->>revision')
  if (!old || (eq('updated_at') && old.updated_at !== eq('updated_at')) || (revision !== undefined && old.value.revision !== revision)) return one(null)
  rows.set(eq('key'), { ...old, ...body })
  return one(rows.get(eq('key')))
}
const { KEY, DEFAULTS, SLOTS, chooseConcept, controlCuration, decideProposal, learn, publicView, readCuration, shortlist, slotQueries, tickCuration, knownMarks, cleanSettings } = await import('../src/lib/curation.js')
const { TOPICS, designDirections, topicSuggestions } = await import('../src/lib/curationTopics.js')

// A shop that answers every phrase with titles made of its own words, like a real relevance search, plus noise.
let id = 1005000000000
let calls = []
const shop = async (phrase) => {
  calls.push(phrase)
  const product = (title, purchases = 50) => ({ id: String((id += 1)), title, image: `https://ae01.alicdn.com/kf/S${String(id).padStart(30, 'a')}.jpg`, url: `https://www.aliexpress.com/item/${id}.html`, price: '89.90', currency: 'ILS', rating: '96.1%', purchases: String(purchases), shop: '' })
  return [product(`${phrase} A natural ${id}`), product(`${phrase} B soft ${id}`), product(`${phrase} C Disney Frozen Elsa`), product('Car Phone Holder Magnetic', 90000), product(`${phrase} D`, 2)]
}
const deps = { ready: true, visualReady:true, judge:async (items,slot,ctx)=>new Map(items.map((p,i)=>[i,{fit:9,photoVerified:true,relevant:true,imageKind:'product',name:SLOTS[slot].he,colors:['שמנת'],materials:['כותנה'],styles:[ctx.style],ages:[ctx.age],aesthetics:[],tags:ctx.topic?[ctx.topic]:[],why:'תמונת דגם לבדיקה'}])), skus:async id=>[{skuId:id+'1',name:'model',image:`https://ae01.alicdn.com/kf/S${String(id).padStart(30,'a')}.jpg`,size:'40 cm',price:'89.90',currency:'ILS',available:true,deliveryIsrael:true}],search: shop, links: async (urls) => new Map(urls.map((u) => [u, 'https://s.click.aliexpress.com/e/' + u.slice(-9, -5)])), names: async () => [] }
const studio = () => rows.get('studio')?.value.items || []
const reset = () => { rows.clear(); calls = [] }
const setBuilder = (workspace) => rows.set('studio_builder_v1', { key: 'studio_builder_v1', value: { revision: 'r1', workspace: { version: 1, boards: [], reviews: {}, searches: [], ...workspace } } })

test('08-29/30/31: a run with no page open fills the product queue (with lighting) and builds whole collections', async () => {
  reset()
  assert.equal((await tickCuration({ deps })).skipped, 'idle')
  await controlCuration('start', { hours: 3, maxCollections: 2, aiCalls:200, confirmVisualCost:true })
  for (let i = 0; i < 12; i += 1) await tickCuration({ deps, budgetMs: 400 })
  const s = await readCuration()
  assert.equal(s.status, 'running')
  assert.equal(s.proposals.length, 2)
  assert.equal(s.run.added, studio().length)
  assert.ok(s.run.lighting >= 3)
  assert.ok(studio().every((i) => i.facts.source.includes('AliExpress API') && i.facts.affiliateLink && i.facts.originalTitle && !/disney|phone/i.test(i.facts.originalTitle)))
  assert.ok(studio().every((i) => /[א-ת]/.test(i.title) && i.title.length < 60))
  for (const p of s.proposals) {
    assert.equal(p.age, '0-2'); assert.equal(p.gender, 'girl'); assert.equal(p.status, 'waiting')
    assert.ok(p.name && p.nameEn && p.story && p.wallLayout && p.scale && p.materials.length)
    for (const k of ['lamp', 'rug', 'art']) assert.ok(p.items[k].length)
    assert.ok(Object.values(p.items).flat().every((x) => studio().some((i) => i.id === x)))
    assert.ok(p.missing.some((m) => m.category === 'ריהוט'))
  }
  assert.notEqual(s.proposals[0].topic, s.proposals[1].topic)
  assert.equal(new Set(studio().map((i) => i.productKey)).size, studio().length)
  // Nothing was approved by the engine, and the designer's own document was not touched.
  assert.equal(rows.has('studio_builder_v1'), false)
})

test('08-27/32: a rejected product does not come back from another listing, and leaves the proposal; restoring works', async () => {
  const s = await readCuration()
  const p = s.proposals[0]
  const bad = studio().find((i) => i.id === p.items.shelf[0])
  setBuilder({ reviews: Object.fromEntries(p.items.shelf.map((x) => [x, { status: 'rejected', category: 'מדף' }])) })
  for (let i = 0; i < 3; i += 1) await tickCuration({ deps, budgetMs: 1 })
  const after = await readCuration()
  assert.ok(after.rejectedKeys.includes(bad.productKey))
  const again = { id: '777', title: bad.facts.originalTitle, image: bad.image + '?x=1', url: 'https://he.aliexpress.com/item/777.html', price: '5', currency: 'ILS', rating: '99%', purchases: '9' }
  const found = shortlist([again], [['shelf']], { marks: new Set() }, { rejected: new Set(after.rejectedKeys) })
  assert.deepEqual([found.list.length, found.known], [1, 0])
  assert.ok(after.rejectedKeys.includes(bad.productKey))
  const refilled = after.proposals.find((x) => x.id === p.id)
  assert.ok(refilled.items.shelf.some((x) => !p.items.shelf.includes(x)))
  setBuilder({ reviews: {} })
  await tickCuration({ deps, budgetMs: 50 })
  assert.ok(!(await readCuration()).rejectedKeys.includes(bad.productKey))
})

test('08-31: a rejected collection keeps its identity and is not proposed again; a rejected direction blocks the topic', async () => {
  const before = await readCuration()
  const [a, b] = before.proposals
  await decideProposal(a.id, { decision: 'rejected' })
  await decideProposal(b.id, { decision: 'rejected', reason: 'כל הכיוון' })
  for (let i = 0; i < 8; i += 1) await tickCuration({ deps, budgetMs: 400 })
  const s = await readCuration()
  assert.ok(s.proposals.length > 2)
  assert.equal(s.proposals.filter((p) => p.topic === a.topic && p.age === a.age).length, 1)
  assert.equal(s.proposals.filter((p) => p.topic === b.topic).length, 1)
  await decideProposal(a.id, { decision: 'waiting' })
  assert.equal((await readCuration()).proposals.find((p) => p.id === a.id).decisions.length, 2)
})

test('08-29: pause and stop hold the work, the time limit ends it with a report, and the daily run starts again', async () => {
  await controlCuration('pause')
  const n = calls.length
  assert.equal((await tickCuration({ deps })).skipped, 'paused')
  assert.equal(calls.length, n)
  await controlCuration('start')
  assert.equal((await readCuration()).status, 'running')
  const late = Date.parse((await readCuration()).run.endsAt) + 1000
  assert.equal((await tickCuration({ deps, now: () => late })).skipped, 'done')
  const s = await readCuration()
  assert.equal(s.runs[0].why, 'הסתיים הזמן שנקבע')
  assert.equal(s.runs[0].added > 0, true)
  assert.equal((await tickCuration({ deps, now: () => late })).skipped, 'done')
  await tickCuration({ deps, budgetMs: -1, now: () => Date.parse(s.run.startedAt) + 86400000 })
  assert.equal((await readCuration()).run.by, 'schedule')
  await controlCuration('stop')
  assert.equal((await tickCuration({ deps })).skipped, 'stopped')
})

test('08-03: a shop that does not answer is a visible block, never made-up products', async () => {
  reset()
  await controlCuration('start')
  await tickCuration({ deps: { ...deps, search: async () => { throw new Error('ApiCallLimit') } } })
  const s = await readCuration()
  assert.equal(studio().length, 0)
  assert.match(s.blockers.find((b) => b.code === 'aliexpress').text, /ApiCallLimit/)
  assert.equal(s.run.added, 0)
  await controlCuration('stop'); await controlCuration('start')
  assert.equal((await tickCuration({ deps: { ...deps, ready: false } })).skipped, 'blocked')
  assert.match((await readCuration()).blockers.find((b) => b.code === 'keys').text, /חסרים מפתחות/)
})

test('08-07: open lines of a collection in work are filled first and keep the name of that collection', async () => {
  reset()
  setBuilder({ boards: [{ id: 'w', name: 'Enchanted Woodland', concept: 'חיות יער, וינטג׳', age: '0-2', gender: 'unisex', scale: 'happy-colorful', pieces: [], options: [], assets: [], plan: [{ id: 'l1', name: 'מנורת שולחן ראטן טבעי', category: 'מנורה' }, { id: 'l2', name: 'מסגרת', category: 'תמונות', supplier: 'IKEA' }] }] })
  await controlCuration('start',{aiCalls:20,confirmVisualCost:true})
  await tickCuration({ deps, budgetMs: 1 })
  assert.ok(calls[0].includes('rattan') && calls[0].includes('lamp'))
  assert.ok(studio().length && studio().every((i) => i.facts.sugFor.startsWith('Enchanted Woodland')))
  assert.ok(!calls.some((c) => /frame/.test(c)))
})

test('08-32: decisions change the order, and brand-level negative feedback changes ranking but does not ban a whole material', () => {
  const item = (n, m) => ({ id: n, title: n, facts: { sugCategory: 'מנורה', sugMaterials: m } })
  const items = [item('1', 'מתכת'), item('2', 'מתכת'), item('3', 'מתכת'), item('4', 'מתכת'), item('5', 'ראטן')]
  const taste = learn(items, { 1: { status: 'rejected',reason:'לא בשפת Petite Dreams' }, 2: { status: 'rejected',reason:'איכות' }, 3: { status: 'rejected',reason:'לא בסגנון' }, 4: { status: 'rejected',reason:'לא בסגנון' }, 5: { status: 'approved' } })
  assert.ok(taste.score(['מנורה|ראטן']) > 0 && taste.score(['מנורה|מתכת']) < 0)
  assert.equal(taste.blocked(['מנורה|מתכת']), '')
  assert.equal(taste.blocked(['שטיח|מתכת']), '')
})

test('08: every topic gives directions and searchable parts, and choosing a world gives suitable topics first', () => {
  for (const t of TOPICS) {
    assert.equal(designDirections(t).length, 3)
    for (const d of designDirections(t)) for (const slot of Object.keys(SLOTS)) for (const [phrase, groups] of slotQueries(slot, { ...t, style: d.style, age: t.ages[0] })) assert.ok(phrase && groups.every((g) => g?.length), t.topic + slot)
  }
  const list = topicSuggestions({ world: 'עולם החיות', age: '0-2', gender: 'girl' })
  assert.equal(list.length, 12)
  assert.ok(list[0].fits && !list.at(-1).fits)
  assert.throws(() => cleanSettings({ hours: 99 }, DEFAULTS))
  assert.ok(knownMarks([{ url: 'https://www.aliexpress.com/item/1005001234567.html' }]).has('aliexpress:1005001234567'))
  assert.equal(KEY, 'studio_curation_v2')
})

test('studio-qa fixes: world-only directions, strict data/room filters, reason learning, fast collection proposal, and live credits blocker', async () => {
  // 1. Choosing a world immediately yields 3 design directions without picking a subtopic first.
  const worldDirs = designDirections({ world: 'עולם החיות', age: '0-2', gender: 'girl' })
  assert.equal(worldDirs.length, 3)
  assert.ok(worldDirs.every((d) => d.topic && d.title && d.style && d.scale))

  // 2. Strict data, non-kids-room, and lamp-parts filtering in shortlist().
  const badItems = [
    { id: '1', title: 'Kids Rattan Pendant Lamp Nursery', image: 'https://ae01.alicdn.com/kf/Saaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1.jpg', url: 'https://www.aliexpress.com/item/1.html', price: '197.90', currency: 'ILS', rating: '', purchases: '0' },
    { id: '2', title: 'Green Leaf Wall Sticker Kitchen Living Room Nature Home Decor', image: 'https://ae01.alicdn.com/kf/Saaaaaaaaaaaaaaaaaaaaaaaaaaaaaa2.jpg', url: 'https://www.aliexpress.com/item/2.html', price: '29.90', currency: 'ILS', rating: '97%', purchases: '120' },
    { id: '3', title: '10pcs Chandelier Crystal Glass Prisms Suncatcher Hanging Pendant Parts', image: 'https://ae01.alicdn.com/kf/Saaaaaaaaaaaaaaaaaaaaaaaaaaaaaa3.jpg', url: 'https://www.aliexpress.com/item/3.html', price: '24.90', currency: 'ILS', rating: '98%', purchases: '300' },
    { id: '4', title: 'Nursery Fabric Pendant Lamp Warm Kids Bedroom Ceiling Light', image: 'https://ae01.alicdn.com/kf/Saaaaaaaaaaaaaaaaaaaaaaaaaaaaaa4.jpg', url: 'https://www.aliexpress.com/item/4.html', price: '180.00', currency: 'ILS', rating: '96%', purchases: '42' },
  ]
  const filtered = shortlist(badItems, null, { marks: new Set() }, { category: 'מנורה' })
  assert.deepEqual(filtered.list.map((p) => p.id), ['4'])

  // 3. Learning from rejection reasons ("מחיר", "איכות", "צבע") enforces caps and rules deterministically.
  const reviewedItems = [
    { id: 'p1', title: 'מנורת דוב עץ', price: '491.90 ILS', facts: { sugCategory: 'מנורה', sugMaterials: 'עץ', sugColors: 'כתום' } },
    { id: 'p2', title: 'מנורת בד כתומה', price: '140 ILS', facts: { sugCategory: 'מנורה', sugMaterials: 'בד', sugColors: 'כתום' } },
    { id: 'p3', title: 'שטיח צמר', price: '120 ILS', facts: { sugCategory: 'שטיח', sugMaterials: 'צמר' } },
  ]
  const taste = learn(reviewedItems, {
    p1: { status: 'rejected', category: 'מנורה', reason: 'מחיר' },
    p2: { status: 'rejected', category: 'מנורה', reason: 'צבע' },
    p3: { status: 'rejected', category: 'שטיח', reason: 'איכות' },
  })
  assert.ok(taste.priceCap['מנורה'] && taste.priceCap['מנורה'] < 491)
  assert.deepEqual(taste.qualityBar['שטיח'], { minRating: 93, minPurchases: 15 })
  assert.ok(taste.rules.some((r) => r.includes('מנורה')))
  assert.ok(taste.disliked[0].includes('491.90 ILS') && taste.disliked[0].includes('מחיר'))
  const priceFiltered = shortlist([
    { id: '10', title: 'Expensive Kids Fabric Pendant Lamp', image: 'https://ae01.alicdn.com/kf/Sbbbbbbbbbbbbbbbbbbbbbbbbbbbb10.jpg', url: 'https://www.aliexpress.com/item/10.html', price: '1117.99', currency: 'ILS', rating: '98%', purchases: '50' },
    { id: '11', title: 'Affordable Kids Fabric Pendant Lamp', image: 'https://ae01.alicdn.com/kf/Sbbbbbbbbbbbbbbbbbbbbbbbbbbbb11.jpg', url: 'https://www.aliexpress.com/item/11.html', price: '190.00', currency: 'ILS', rating: '96%', purchases: '50' },
  ], null, { marks: new Set() }, { category: 'מנורה', taste })
  assert.deepEqual(priceFiltered.list.map((p) => p.id), ['11'])

  // 4. Even when an existing board has many open lines and maxProducts is 12, a complete collection proposal is produced.
  reset()
  const manyLines = Array.from({ length: 20 }, (_, i) => ({ id: `l${i}`, name: `מנורת בד חדר ילדים ${i}`, category: 'מנורה' }))
  setBuilder({ boards: [{ id: 'ew', name: 'Enchanted Woodland', concept: 'יער', age: '0-2', gender: 'unisex', scale: 'happy-colorful', pieces: [], options: [], assets: [], plan: manyLines }] })
  await controlCuration('start', { hours: 1, maxProducts: 12, maxCollections: 2, aiCalls: 80, confirmVisualCost:true })
  for (let i = 0; i < 12; i += 1) await tickCuration({ deps, budgetMs: 400 })
  const afterRun = await readCuration()
  assert.ok(afterRun.proposals.length >= 1, 'should propose at least one collection despite open board lines')

  // 5. publicView exposes scraping credits state and raises a visible blocker when ScrapingBee has no credits.
  const view = publicView(afterRun, { scraping: { state: 'no_credits', remaining: 0, max: 1000, renewalDate: '2026-06-01' } })
  assert.equal(view.connections.scraping.state, 'no_credits')
  assert.equal(view.connections.scraping.remaining, 0)
  assert.ok(view.blockers.some((b) => b.code === 'scraping_credits' && /ScrapingBee/.test(b.text)))
})

test('collection like and dislike teach the next collection what she likes', () => {
  const liked = learn([], {}, [{ status: 'approved', name: 'שורשים', topic: 'טבע וקיימות', world: 'תחביבים ולייף סטייל', style: 'Nordic', age: '6-10', scale: 'fresh-greens', materials: ['עץ בהיר', 'כותנה'] }])
  const disliked = learn([], {}, [{ status: 'rejected', name: 'שורשים', topic: 'טבע וקיימות', world: 'תחביבים ולייף סטייל', style: 'Nordic', age: '6-10', scale: 'fresh-greens', materials: ['עץ בהיר'], decisions: [{ decision: 'rejected', reason: 'לא בסגנון' }] }])
  const maybe = learn([], {}, [{ status: 'maybe', name: 'שורשים', topic: 'טבע וקיימות', world: 'תחביבים ולייף סטייל', style: 'Nordic' }])
  assert.ok(liked.score(['סגנון|Nordic', 'עולם|תחביבים ולייף סטייל']) > 0)
  assert.ok(disliked.score(['סגנון|Nordic']) < 0)
  assert.equal(maybe.score(['סגנון|Nordic']), 0)
  assert.match(liked.liked[0], /שורשים/)
  assert.match(disliked.disliked[0], /לא בסגנון/)

  const settings = { ...DEFAULTS, ages: ['0-2'], gender: 'girl' }
  const afterLike = chooseConcept({
    settings, blockedTopics: [], run: { skipped: [] },
    proposals: [{ world: 'עולם החיות', topic: 'חיות יער', age: '0-2', status: 'approved', style: 'Nordic' }],
  }, [], learn([], {}, [{ status: 'approved', topic: 'חיות יער', world: 'עולם החיות', style: 'Nordic', age: '0-2', scale: 'warm-natural', materials: ['עץ בהיר'], name: 'לחישות היער' }]))
  assert.equal(afterLike.world, 'עולם החיות')
  assert.equal(afterLike.style, 'Nordic')

  const afterDislike = chooseConcept({
    settings, blockedTopics: [], run: { skipped: [] },
    proposals: [{ world: 'עולם החיות', topic: 'חיות יער', age: '0-2', status: 'rejected', style: 'Nordic' }],
  }, [], learn([], {}, [{ status: 'rejected', topic: 'חיות יער', world: 'עולם החיות', style: 'Nordic', age: '0-2', name: 'לחישות היער', decisions: [{ reason: 'לא בסגנון' }] }]))
  assert.notEqual(afterDislike.style, 'Nordic')
})

test('later collections reuse a good library rug when search only finds rugs already in the studio', async () => {
  reset()
  const rugIds = ['9001', '9002']
  const search = async (phrase) => {
    calls.push(phrase)
    if (/rug|carpet/.test(phrase)) {
      return rugIds.map((id, n) => ({ id, title: `${phrase} round cotton rug ${n}`, image: `https://ae01.alicdn.com/kf/S${String(id).padStart(30, 'a')}.jpg`, url: `https://www.aliexpress.com/item/${id}.html`, price: '89.90', currency: 'ILS', rating: '96.1%', purchases: '50', shop: '' }))
    }
    return shop(phrase)
  }
  await controlCuration('start', { hours: 1, maxCollections: 2, aiCalls: 80, confirmVisualCost:true })
  for (let i = 0; i < 16; i += 1) await tickCuration({ deps: { ...deps, search }, budgetMs: 400 })
  const s = await readCuration()
  assert.equal(s.proposals.length, 2)
  for (const p of s.proposals) assert.ok(p.items.rug?.length, p.name)
  assert.ok(s.proposals[1].items.rug.some((id) => s.proposals[0].items.rug.includes(id)))
})

test('DNA pilot is read-only, uses a maximum of three visual calls, and never approves or adds products', async () => {
  const { pilotCuration } = await import('../src/lib/curation.js')
  reset()
  let judged=0
  await assert.rejects(pilotCuration({},deps), /לאשר עלות/)
  const result=await pilotCuration({confirmVisualCost:true},{...deps,judge:async(...args)=>{judged++;return deps.judge(...args)}})
  assert.equal(result.aiCalls,3)
  assert.equal(judged,3)
  assert.equal(result.results.length,3)
  assert.ok(result.results.every(r=>r.found>0&&r.assessments.length>0))
  assert.equal(rows.size,0)
})
