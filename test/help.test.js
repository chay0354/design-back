import test from 'node:test'
import assert from 'node:assert/strict'
import { faqText, systemPrompt } from '../src/routes/help.js'

test('help bot: the FAQ uses the admin wording when edited', () => {
  const base = faqText({})
  assert.match(base, /מה בעצם מקבלים בחבילת העיצוב\?/)
  const edited = faqText({ 'faq.package.0.q': 'שאלה ערוכה?' })
  assert.match(edited, /שאלה ערוכה\?/)
  assert.doesNotMatch(edited, /מה בעצם מקבלים בחבילת העיצוב\?/)
})

test('help bot: prices come from the server pricing and contacts from the footer', () => {
  const prompt = systemPrompt({ texts: { 'footer.config': JSON.stringify({ email: 'hello@example.com', phone: '050-0000000' }) } })
  assert.match(prompt, /540 ₪/)
  assert.match(prompt, /6 תשלומים של 90 ₪/)
  assert.match(prompt, /20% הנחה \(432 ₪\)/)
  assert.match(prompt, /hello@example\.com/)
  assert.match(prompt, /050-0000000/)
  assert.match(prompt, /המשתמש\/ת לא מחובר\/ת/)
})

test('help bot: extra knowledge from the team is included', () => {
  assert.match(systemPrompt({ texts: { 'help.knowledge': 'שעות פעילות: א׳–ה׳' } }), /שעות פעילות/)
})
