import test from 'node:test'
import assert from 'node:assert/strict'
import { faqText, systemPrompt } from '../src/routes/help.js'
import { cleanReply, EMAIL_CTA, gatesFrom, pageType } from '../src/lib/assistant/prompt.js'
import { BUSINESS, TECHNICAL } from '../src/lib/assistant/knowledge.js'

test('help bot: the FAQ uses the admin wording when edited', () => {
  const edited = faqText({ 'faq2.package.included.q': 'שאלה ערוכה?', 'faq.package.0.q': 'ניסוח ישן' })
  assert.match(edited, /שאלה ערוכה\?/)
  assert.doesNotMatch(edited, /ניסוח ישן/)
})

test('one source: the FAQ and the terms as edited in the admin reach the assistant, and unpublished content is not mentioned', () => {
  const texts = { 'terms.7.0': 'תנאי ביטול שנערכו בניהול.', 'faq2.purchase.validity.a0': 'תוקף שנערך בניהול.' }
  const closed = systemPrompt({ texts, live: { ella: false, masterclass: false, edit: false, corners: false } })
  assert.match(closed, /תנאי ביטול שנערכו בניהול/)
  assert.match(closed, /תוקף שנערך בניהול/)
  assert.doesNotMatch(faqText(texts, {}), /Masterclass|מי זאת אלה/)
  assert.match(faqText(texts, { ella: true, masterclass: true }), /Masterclass[\s\S]*מי זאת אלה/)
})

test('assistant: loads both knowledge modules (154 business + 59 technical intents)', () => {
  assert.equal(BUSINESS.items.length, 154)
  assert.equal(TECHNICAL.items.length, 59)
  const prompt = systemPrompt({})
  assert.match(prompt, /Petite Assistant/)
  assert.match(prompt, /איך זה עובד\?/)
  assert.match(prompt, /לא מצליחה להיכנס לחשבון/)
  assert.match(prompt, /studio@petite-dreams\.com/)
})

test('assistant: no fixed price, no phone, no account data in the prompt', () => {
  const prompt = systemPrompt({ texts: { 'footer.config': JSON.stringify({ phone: '050-0000000' }) } })
  assert.doesNotMatch(prompt, /540 ₪|432 ₪|050-0000000/)
  assert.match(prompt, /המחיר העדכני ואת ההטבות הרלוונטיות/)
})

test('assistant: features that are not live are marked, and the admin can change a gate', () => {
  assert.match(systemPrompt({}), /לא פעיל כרגע/)
  assert.equal(gatesFrom({}).ella, false)
  assert.equal(gatesFrom({ 'assistant.gates': JSON.stringify({ ella: true, nope: true }) }).ella, true)
  assert.equal(gatesFrom({ 'assistant.gates': '{bad' }).club, true)
})

test('assistant: replies keep only verified links and always carry the email button with the studio email', () => {
  const out = cleanReply('[B001] כתבו ל studio@petite-dreams.com או [כאן](https://evil.example/x) או [לאזור](/account) [x](/admin)')
  assert.doesNotMatch(out, /B001|evil|\/admin/)
  assert.match(out, /\[לאזור\]\(\/account\)/)
  assert.ok(out.endsWith(EMAIL_CTA))
  assert.equal(cleanReply(`שלום\n${EMAIL_CTA}`).split(EMAIL_CTA).length, 2)
})

test('assistant: page type is non-personal', () => {
  assert.equal(pageType('/gift/redeem/ABC123'), 'gift')
  assert.equal(pageType('/account/rooms'), 'design_space')
  assert.equal(pageType('/'), 'homepage')
})

test('help bot: extra knowledge from the team is included', () => {
  assert.match(systemPrompt({ texts: { 'help.knowledge': 'שעות פעילות: א׳–ה׳' } }), /שעות פעילות/)
})
