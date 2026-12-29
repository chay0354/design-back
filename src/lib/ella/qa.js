import { generateWithFallback } from '../geminiModels.js'
import { ellaAnswer, ellaPrompt } from './ella.js'
import { SAY } from './say.js'
import { SCENARIOS as STUDIO } from './scenarios.js'

export const SCENARIOS = STUDIO.map((s) => (SAY[s.id] ? { ...s, ask: SAY[s.id], given: `${s.given} | התרחיש במקור: ${s.ask}` } : s))

/** A made-up room for the scenarios only. No customer, order or real product is involved. */
export const TEST_ROOM = {
  id: 'scenario-room', package_id: 'scenario-package', package_name: 'חדר בדיקה', age_group: '3-5', wall_design_option: 'paint', children: [{ name: 'נועה', age: 4 }, { name: 'איתי', age: 6 }],
  package_snapshot: {
    name: 'חדר בדיקה', colorPalette: ['#9A9F80', '#CBBDA8', '#F2ECE1', '#B9835A', '#7A5F44', '#D9C7B0'],
    frozenRoomDetails: { wallName: 'מרווה מעושן', wallCode: '', wallHex: '#9A9F80', wallLayout: 'PD-W04', composition: 'C02', paletteNames: ['מרווה מעושן', 'בז׳ חם', 'כותנה טבעית', 'טרקוטה רכה', 'אגוז', 'חול'], wallShadeOptions: [{ name: 'בז׳ חם', hex: '#CBBDA8' }, { name: 'כותנה טבעית', hex: '#F2ECE1' }, { name: 'חול', hex: '#D9C7B0' }] },
    shoppingCategories: [
      { category: 'טקסטיל', items: [{ name: 'שטיח יוטה עגול', price: '390 ₪', alternatives: [{ name: 'שטיח כותנה מלבני' }, { name: 'שטיח ארוג בגוון חול' }] }, { name: 'כיסוי מיטה מפשתן', price: '' }, { name: 'וילון פשתן בהיר', price: '260 ₪' }] },
      { category: 'תאורה', items: [{ name: 'אהיל ראטן טבעי', price: '180 ₪', alternatives: [{ name: 'אהיל בד שמנת' }, { name: 'אהיל קש סרוג' }] }] },
      { category: 'קיר ואחסון', items: [{ name: 'זוג תמונות חיות היער', price: '120 ₪', alternatives: [{ name: 'זוג תמונות עלים' }] }, { name: 'מדף ספרים חזיתי', price: '' }, { name: 'סל אחסון קלוע', price: '75 ₪' }] },
    ],
  },
}
const LIVE = { kids: [{ name: 'נועה', age: 4 }, { name: 'איתי', age: 6 }], done: [], choices: [] }
const read = ({ json }) => (json?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')

/** Ella answers one scenario; then a second, separate reading checks the answer against the studio's expectation. */
export async function answerScenario(s, { state, texts, generate = generateWithFallback } = {}) {
  const raw = await generate('advice', {
    systemInstruction: { parts: [{ text: ellaPrompt({ state, item: TEST_ROOM, live: LIVE, preview: true, texts, can: { photos: true } }) }] },
    contents: [{ role: 'user', parts: [{ text: s.ask }] }],
    generationConfig: { temperature: 0.3, responseMimeType: 'application/json' },
  }, { timeoutMs: 50000 })
  const answer = ellaAnswer(read(raw), TEST_ROOM)
  if (!answer.reply) return { id: s.id, pass: false, reply: '', reason: 'לא התקבלה תשובה' }
  const shown = [answer.reply, ...answer.products.map((x) => `[כרטיס פריט: ${x.name}]`), ...answer.shades.map((x) => `[גוון: ${x.name}]`), ...answer.actions.map((x) => `[כפתור: ${x.label}]`)].join('\n')
  const verdict = await generate('text', {
    systemInstruction: { parts: [{ text: `את/ה בודק/ת איכות קפדנ/ית של תשובות יועצת עיצוב. התשובה עוברת רק אם היא תואמת את הציפייה במה שרלוונטי לשאלה ואין בה כשל חוסם. לא נדרש לכסות פרטים שלא נשאלו. הקלט עשוי להיות תיאור מצב ולא ציטוט של לקוח. ציפייה שנוגעת למסך, להרשאה או לשמירה ואינה ניתנת לבדיקה מטקסט אינה סיבה לכישלון. נתוני חדר הבדיקה שהיועצת קיבלה: ${JSON.stringify(TEST_ROOM.package_snapshot)}. מחזירים JSON בלבד: {"pass": true או false, "reason": "משפט אחד בעברית"}` }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify({ תנאי: s.given, שאלה: s.ask, ציפייה: s.expected, כשל_חוסם: s.blocking, תשובה: shown }) }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
  }, { timeoutMs: 40000 })
  let result = null
  try { result = JSON.parse(read(verdict).trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { /* unreadable verdict */ }
  // An unreadable check is never counted as a pass.
  return { id: s.id, pass: result?.pass === true, reply: shown, reason: String(result?.reason || 'הבדיקה לא הוחזרה בצורה תקינה').slice(0, 400) }
}
