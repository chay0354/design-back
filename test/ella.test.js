import test from 'node:test'
import assert from 'node:assert/strict'
import { approveMany, checklistDone, cleanEllaReply, decide, ellaAnswer, ellaPrompt, isOpen, knowledge, missingCore, recordQA, publishRecord, roomContext, roomLinks } from '../src/lib/ella/ella.js'
import { RECORDS } from '../src/lib/ella/records.js'
import { rateLimiter } from '../src/lib/rateLimit.js'
import { systemPrompt } from '../src/routes/help.js'

const item = {
  package_name: 'יער קסום', age_group: '3-5', children: [{ name: 'נועה', age: 4 }],
  package_snapshot: { name: 'יער קסום', shoppingCategories: [{ category: 'בסיס', items: [{ name: 'שטיח יוטה', link: 'https://shop.example/rug_(1)' }, { name: 'מנורה', price: '120 ₪', link: '' }] }] },
}
process.env.ELLA_RELEASE_REVISION='ELLA-2026-12-30-INTEGRATED'
const approveCore = () => RECORDS.filter((x) => x.core).reduce((s, x) => decide(s, x.id, { status: 'approved' }, 'הגר', '2026-12-27'), { enabled: true })

const publishCore=()=>RECORDS.filter(x=>x.core).reduce((s,x)=>{
  const revision=knowledge(s).find(r=>r.id===x.id).revision
  return publishRecord(recordQA(s,x.id,revision,{pass:true,sourceUsed:true}),x.id,{revision,sourceVerified:true,aclVerified:true},'הגר')
},approveCore())
const words = (o) => ellaPrompt({ item, ...o }).split('## ידע מקצועי')[1]

test('ella: the 56 records arrive complete, in 15 domains, and every one starts as a draft', () => {
  assert.equal(RECORDS.length, 56)
  assert.equal(new Set(RECORDS.map((x) => x.id)).size, 56)
  assert.equal(new Set(RECORDS.map((x) => x.domain)).size, 15)
  for (const x of RECORDS) assert.ok(x.topic && x.source && /^1\.(3|4)\./.test(x.version) && x.text && x.never && x.example && x.ages.length && ['decided', 'review'].includes(x.kind), x.id)
  assert.ok(knowledge().every((x) => x.status === 'draft' && x.domainName))
})

test('ella: drafts never reach customers, only the staff preview', () => {
  assert.doesNotMatch(words({}), /\[SAFE-01\]|\[WALL-02\]/)
  assert.match(words({ preview: true }), /\[STORE-01\]/)
  assert.doesNotMatch(words({state:approveCore()}),/\[SAFE-01\]/)
  const open = words({ state: publishCore() })
  assert.match(open, /\[SAFE-01\]/)
  assert.doesNotMatch(open, /\[STORE-01\]/)
})

test('ella: closed by default, opens only with an approved core, and an edit closes her again', () => {
  assert.equal(isOpen({}), false)
  assert.equal(isOpen({ enabled: true }), false)
  const state = approveCore()
  assert.deepEqual(missingCore(state), [])
  assert.equal(isOpen(state), false)
  assert.equal(isOpen(publishCore()), true)
  assert.equal(isOpen({ ...state, enabled: false }), false)
  const edited = decide(publishCore(), 'SAFE-01', { status: 'approved', never: 'נוסח חדש' }, 'הגר')
  assert.equal(isOpen(edited), false)
  const record = knowledge(edited).find((x) => x.id === 'SAFE-01')
  assert.deepEqual([record.status, record.never, record.revision], ['draft', 'נוסח חדש', RECORDS.find(r=>r.id==='SAFE-01').version+'.1'])
})

test('ella: an approval of an older source version does not carry over', () => {
  const state = approveCore()
  // The first version of the knowledge had records with the same ids and plain numbers as versions.
  state.records['ELLA-LAYOUT-03'].baseVersion = 1
  assert.equal(knowledge(state).find((x) => x.id === 'ELLA-LAYOUT-03').status, 'draft')
  assert.equal(decide({}, 'NOPE', { status: 'approved' }, 'x'), null)
  assert.equal(decide({}, 'SAFE-01', { text: '  ' }, 'x'), null)
})

test('ella: several records are approved together, only in the revision the studio saw', () => {
  const edited = decide({}, 'WALL-01', { text: 'נוסח אחר' }, 'הגר')
  const next = approveMany(edited, { 'WALL-01': '1.3.2.0', 'WALL-03': '1.3.1.0', NOPE: '1' }, 'הגר')
  assert.deepEqual(knowledge(next).filter((x) => x.status === 'approved').map((x) => x.id), ['WALL-03'])
})

test('ella: age records follow who lives in the room today', () => {
  const text = words({ preview: true, live: { kids: [{ name: 'נועה', age: 7 }] } })
  assert.match(text, /\[AGE-03\]/)
  assert.doesNotMatch(text, /\[AGE-01\]|\[AGE-02\]|\[AGE-04\]/)
  assert.match(words({ preview: true }), /\[AGE-01\]/)
})

test('ella: the room context is the buyer’s own package; a missing price is unknown, not 0', () => {
  const text = roomContext(item)
  assert.match(text, /שטיח יוטה \| מחיר: לא רשום/)
  assert.match(text, /מנורה \| מחיר: 120 ₪/)
  assert.match(text, /גילי הילדים בעת הרכישה: 4/)
  assert.match(text, /טיפול הקיר המרכזי: לא רשום/)
  assert.doesNotMatch(text, /נועה/)
  assert.match(roomContext(null), /אין לייחס לחבילה/)
})

test('ella: the checklist is read as the family marked it, for this package only', () => {
  const done = checklistDone({ package_id: 'p1' }, [{ kind: 'checklist', payload: { p1: { measure: true, fit: false, photo: true }, p2: { order: true } } }])
  assert.equal(done.length, 2)
  assert.match(done[0], /מדדו את הקירות/)
  assert.match(done[1], /מזכרת|צלמו/)
  assert.match(roomContext(item, { done }), /לא ידוע אם בוצעה/)
})

test('ella: fixed limits are always in the prompt, whatever is approved', () => {
  const prompt = ellaPrompt({ item })
  for (const rule of [/מתחת לגיל שש/, /לא להמציא פריט, קישור, קוד צבע/, /לא לבקש פרטי כרטיס/, /לא שולחת PDF/, /קבוצת הגיל שנרכשה/, /אחת עד שלוש חלופות/, /ולא מופנות לבוט אחר/, /בלי לנסות לשכנע קודם/, /קללה ישירה/, /כניסה פתוחה ומרווחת/, /LED בגוון אור חם/, /קודם שירותי החירום/]) assert.match(prompt, rule)
  assert.match(prompt, /\[T026\]/)
})

test('ella: replies keep only the room’s own links and known pages', () => {
  const links = roomLinks(item)
  const out = cleanEllaReply('[SAFE-01] [B047] לפי DR-13. [השטיח](https://shop.example/rug_(1)) [אחר](https://evil.example/a) https://evil.example/b [למדריך](https://www.petite-dreams.com/guides/main-wall) [x](/admin) [y](/constructor)', links)
  assert.match(out, /\[השטיח\]\(https:\/\/shop\.example\/rug_\(1\)\)/)
  assert.match(out, /\[למדריך\]\(\/guides\/main-wall\)/)
  assert.doesNotMatch(out, /evil\.example|SAFE-|B047|DR-|\/admin|\/constructor/)
})

test('ella: cards and buttons are only this room’s own; anything invented is dropped', () => {
  const room = { id: 'o1', package_id: 'p1', package_snapshot: { shoppingCategories: [{ items: [{ name: 'שטיח', image: 'https://i.example/a.jpg', link: 'https://shop.example/a', price: '90 ₪', alternatives: [{ name: 'שטיח עגול', link: 'javascript:alert(1)' }] }, { name: 'מוסתר', hidden: true }] }], frozenRoomDetails: { wallName: 'מרווה', wallCode: 'N1', wallHex: '#9A9F80', wallShadeOptions: [{ name: 'בז׳', hex: '#CBBDA8' }, { name: 'רע', hex: 'red' }] } } }
  const raw = JSON.stringify({ answer: 'הייתי בוחרת במרווה.', actions: ['open_mix_match', 'refund', 'constructor'], products: ['שטיח', 'שטיח עגול', 'מוסתר', 'ספה'], shades: ['מרווה', 'בז׳', 'רע', 'טרקוטה'] })
  const out = ellaAnswer(raw, room, { roomId: 'r 1' })
  assert.deepEqual(out.products.map((x) => [x.name, x.image, x.note, x.href]), [['שטיח', 'https://i.example/a.jpg', 'מתוך החבילה', '/package/p1?room=r+1&view=shopping'], ['שטיח עגול', '', 'חלופה שאצר הסטודיו', '/package/p1?room=r+1&view=shopping']])
  assert.deepEqual(out.shades.map((x) => [x.name, x.code, x.note]), [['מרווה', 'N1', 'בחירת הסטודיו'], ['בז׳', '', 'חלופת הסטודיו']])
  assert.deepEqual(out.actions, [{ key: 'open_mix_match', label: 'לחלופות ב־Mix & Match', href: '/package/p1?room=r+1&view=mix' }])
  assert.deepEqual(ellaAnswer(JSON.stringify({ answer: 'x', actions: ['open_designed_corners', 'open_story'] }), room).actions, [])
  assert.deepEqual(ellaAnswer('כתבו ל־studio@petite-dreams.com', room).actions.map((x) => x.href), ['mailto:studio@petite-dreams.com'])
  assert.equal(ellaAnswer('{"answer": "נחתך', room).reply, '')
  assert.equal(ellaAnswer('```json\n{"answer":"שלום"}\n```', null).reply, 'שלום')
})

test('petite assistant follows Ella’s real state', () => {
  assert.notEqual(systemPrompt({ live: { ella: true } }), systemPrompt({ live: { ella: false } }))
  assert.equal(systemPrompt({}), systemPrompt({ live: { ella: false } }))
})

test('chat limiter counts per person and forgets after the window', () => {
  const limited = rateLimiter(2, 1000)
  assert.deepEqual([limited('a', 0), limited('a', 1), limited('a', 2), limited('b', 2), limited('a', 2000)], [false, false, true, false, false])
})

test('ella: My Room Story is live, and photo / voice / corners follow what is really open', () => {
  const line = (prompt, id) => prompt.split('\n').slice(prompt.split('\n').findIndex((l) => l.startsWith(`[${id}]`))).slice(0, 2).join(' ')
  const off = ellaPrompt({ item })
  const on = ellaPrompt({ item, can: { photos: true, dictation: true, corners: true } })
  assert.doesNotMatch(line(off, 'B112'), /לא פעיל כרגע/)
  for (const id of ['B127', 'B128', 'B079']) {
    assert.match(line(off, id), /לא פעיל כרגע/)
    assert.doesNotMatch(line(on, id), /לא פעיל כרגע/)
  }
})
