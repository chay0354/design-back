import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanEllaReply, decide, ellaPrompt, isOpen, knowledge, missingCore, roomContext, roomLinks } from '../src/lib/ella/ella.js'
import { RECORDS } from '../src/lib/ella/records.js'
import { rateLimiter } from '../src/lib/rateLimit.js'
import { systemPrompt } from '../src/routes/help.js'

const item = {
  package_name: 'יער קסום', age_group: '3-5', children: [{ name: 'נועה', age: 4 }],
  package_snapshot: { name: 'יער קסום', shoppingCategories: [{ category: 'בסיס', items: [{ name: 'שטיח יוטה', link: 'https://shop.example/rug_(1)' }, { name: 'מנורה', price: '120 ₪', link: '' }] }] },
}
const approveCore = () => RECORDS.filter((x) => x.core).reduce((s, x) => decide(s, x.id, { status: 'approved' }, 'הגר', '2026-12-27'), { enabled: true })

test('ella: every record has an id, topic, source, version and status; new professional knowledge starts as a draft', () => {
  assert.equal(new Set(RECORDS.map((x) => x.id)).size, RECORDS.length)
  for (const x of RECORDS) assert.ok(x.id && x.topic && x.source && x.version >= 1 && x.text, x.id)
  assert.deepEqual(RECORDS.filter((x) => x.status === 'approved').map((x) => x.id), ['ELLA-MAIN-WALL', 'ELLA-WALL-TREATMENTS'])
})

test('ella: drafts never reach customers, only the staff preview', () => {
  assert.doesNotMatch(ellaPrompt({ item }), /ELLA-SAFETY|ELLA-LAYOUT-02/)
  assert.match(ellaPrompt({ item }), /ELLA-MAIN-WALL/)
  assert.match(ellaPrompt({ item, preview: true }), /ELLA-LAYOUT-02/)
  assert.match(ellaPrompt({ state: approveCore(), item }), /205\+205=410/)
})

test('ella: closed by default, opens only with an approved core, and an edit closes her again', () => {
  assert.equal(isOpen({}), false)
  assert.equal(isOpen({ enabled: true }), false)
  const state = approveCore()
  assert.deepEqual(missingCore(state), [])
  assert.equal(isOpen(state), true)
  assert.equal(isOpen({ ...state, enabled: false }), false)
  const edited = decide(state, 'ELLA-SAFETY', { status: 'approved', text: 'נוסח חדש' }, 'הגר')
  assert.equal(isOpen(edited), false)
  const record = knowledge(edited).find((x) => x.id === 'ELLA-SAFETY')
  assert.deepEqual([record.status, record.text, record.revision], ['draft', 'נוסח חדש', '1.1'])
})

test('ella: an approval of an older source version does not carry over', () => {
  const state = approveCore()
  state.records['ELLA-SAFETY'].baseVersion = 0
  assert.equal(knowledge(state).find((x) => x.id === 'ELLA-SAFETY').status, 'draft')
  assert.equal(decide({}, 'NOPE', { status: 'approved' }, 'x'), null)
  assert.equal(decide({}, 'ELLA-SAFETY', { text: '  ' }, 'x'), null)
})

test('ella: the room context is the buyer’s own package; a missing price is unknown, not 0', () => {
  const text = roomContext(item)
  assert.match(text, /שטיח יוטה \| מחיר: לא רשום/)
  assert.match(text, /מנורה \| מחיר: 120 ₪/)
  assert.match(text, /גילי הילדים בעת הרכישה: 4/)
  assert.doesNotMatch(text, /נועה/)
  assert.match(roomContext(null), /אין לייחס לחבילה/)
})

test('ella: fixed limits are always in the prompt, whatever is approved', () => {
  const prompt = ellaPrompt({ item })
  for (const rule of [/מתחת לגיל שש/, /לא להמציא פריט, קישור, קוד צבע/, /Petite Assistant/, /לא לבקש פרטי כרטיס/, /לא שולחת PDF/, /קבוצת הגיל שנרכשה/, /אחת עד שלוש חלופות/, /לא משרטטת תכנית מדודה/]) assert.match(prompt, rule)
})

test('ella: replies keep only the room’s own links and known pages', () => {
  const links = roomLinks(item)
  const out = cleanEllaReply('[ELLA-SAFETY] [השטיח](https://shop.example/rug_(1)) [אחר](https://evil.example/a) https://evil.example/b [למדריך](https://www.petite-dreams.com/guides/main-wall) [x](/admin) [y](/constructor)', links)
  assert.match(out, /\[השטיח\]\(https:\/\/shop\.example\/rug_\(1\)\)/)
  assert.match(out, /\[למדריך\]\(\/guides\/main-wall\)/)
  assert.doesNotMatch(out, /evil\.example|ELLA-|\/admin|\/constructor/)
})

test('petite assistant follows Ella’s real state', () => {
  assert.notEqual(systemPrompt({ ellaOpen: true }), systemPrompt({ ellaOpen: false }))
  assert.equal(systemPrompt({}), systemPrompt({ ellaOpen: false }))
})

test('chat limiter counts per person and forgets after the window', () => {
  const limited = rateLimiter(2, 1000)
  assert.deepEqual([limited('a', 0), limited('a', 1), limited('a', 2), limited('b', 2), limited('a', 2000)], [false, false, true, false, false])
})
