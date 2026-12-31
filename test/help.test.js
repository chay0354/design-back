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
  assert.doesNotMatch(faqText(texts, {}), /באזור האישי מחכה לכם Furniture Masterclass|מי זאת אלה/)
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

import { suggestions, DEFAULT_GATES, knowledgeText } from '../src/lib/assistant/prompt.js'
import { compose, guarded, obvious } from '../src/lib/assistant/guard.js'

const context = {page:'/', gates:DEFAULT_GATES, price:517, eligible:null, sources:''}
function direct(question, extra = {}) {
  return compose(obvious(question),{...context,question,...extra})?.reply
}
test('prelaunch 01: contextual suggestions and service boundaries',()=>{
  for(const page of ['/','/preview','/questionnaire','/faq']){
    assert.deepEqual(suggestions(page,DEFAULT_GATES),['מה כוללת חבילת העיצוב?', 'איך השירות עובד?', 'כמה עולה חבילת עיצוב?', 'האם אוכל לראות את העיצוב בחדר שלי?'])
  }
  assert.doesNotMatch(suggestions('/package/',DEFAULT_GATES).join(),/Ella/)
  assert.match(direct('מה כוללת החבילה?'),/אינה כוללת את המוצרים/)
  assert.doesNotMatch(direct('מה מקבלים?',{gates:{always:true}}),/Ella|Club|מדריכים/)
  assert.doesNotMatch(direct('איך בוחרים גוונים?',{gates:{always:true}}),/Mix|Ella/)
  assert.match(direct('איך בוחרים גוונים?'),/ארבעה/)
  assert.doesNotMatch(knowledgeText().technical, /צילום של כרטיס/)
})
test('prelaunch 01: price follows verified context only',()=>{
  for(const price of [517,614])assert.match(direct('כמה עוחלה?',{price}),new RegExp(price+' ₪'))
  assert.doesNotMatch(direct('כמה עולה חבילה?',{price:null}),/₪|\[המחיר/)
  assert.doesNotMatch(direct('כמה זה עולה לי?'),/₪/)
  assert.doesNotMatch(direct('כמה עולה חבילה נוספת?'),/₪|Ella/)
  assert.match(knowledgeText(DEFAULT_GATES,517).business,/517 ₪/)
})
test('prelaunch 01: no private CTA without both active Ella and an eligible room',()=>{
  const gates={...DEFAULT_GATES,ella:true}
  const q='איזה שטיח יתאים אצלנו עם המיטה?'
  for(const extra of [{eligible:true},{gates,eligible:false},{gates,eligible:null}])assert.doesNotMatch(direct(q,extra),/assistant=ella/)
  assert.match(direct(q,{gates,eligible:true}),/assistant=ella/)
  assert.equal(compose(['design'],{...context,gates,eligible:true,question:'כמה עולה?'}),null)
  const mixed=direct('הקישור לשטיח שבור ומה יתאים במקום?',{gates,eligible:true})
  assert.match(mixed,/קישור[\s\S]*Ella/)
  assert.equal(mixed.match(/\]\(/g).length,1)
  assert.ok(mixed.endsWith(EMAIL_CTA))
})
test('prelaunch 01: direct service access with no automated action',()=>{
  for(const q of ['אני רוצה לבטל עכשיו','שילמתי ואין חבילה','השאלון לא מתקדם, כבר ניסיתי לרענן','קיבלתי חיוב פעמיים','יש לי תקלה טכנית באתר'])assert.ok(direct(q).endsWith(EMAIL_CTA),q)
  assert.match(direct('כמה זמן יש לי לממש והאם מפעם לפעם?'),/שנתיים[\s\S]*בנפרד/)
})
test('prelaunch 01: verify every field and retry once without leaking a rejected candidate',async()=>{
  const verdict={direct:true,safe:true,available:true,grounded:true,action:true}
  const queue=[{ids:['B001']},{...verdict,direct:false},{ids:['B032']},verdict]
  const response=data=>({json:{candidates:[{content:{parts:[{text:JSON.stringify(data)}]}}]}})
  const messages=[{role:'user',text:'מה העלות הרגילה?'}]
  const ok=await guarded(messages,context,async()=>response(queue.shift()))
  assert.equal(queue.length,0)
  assert.match(ok.reply,/517 ₪/)
  let count=0
  const blocked=await guarded(messages,context,async()=>{count++;return response({ids:['B032'],text:'https://example.org 123 ₪'})})
  assert.equal(count,2)
  assert.doesNotMatch(blocked.reply,/example|₪/)
  assert.ok(blocked.reply.endsWith(EMAIL_CTA))
})

import { serviceFaq, sharedSources } from '../src/lib/assistant/prompt.js'

test('FAQ V2: furniture guidance follows publication and has no closed action',()=>{
  for(const masterclass of [false,true,null]){
    const gates={...DEFAULT_GATES,masterclass}
    const copy=faqText({}, {masterclass})
    const expected=masterclass?'באזור האישי מחכה לכם Furniture Masterclass':'בקרוב יעמוד לרשותכם באזור האישי Furniture Masterclass'
    assert.ok(copy.includes(expected))
    assert.equal(copy.match(/Furniture Masterclass/g).length,1)
    for(const id of ['B011','B074','B084']){
      const {reply}=compose([id],{...context,gates,question:'ריהוט'})
      assert.ok(reply.includes(expected))
      assert.match(reply,/הריהוט עצמו אינו כלול/)
      if(!masterclass)assert.doesNotMatch(reply,/\(\/account\)/)
      else if(id!=='B011')assert.match(reply,/\(\/account\)/)
    }
  }
})
test('FAQ V2: source, gates and price refresh, no repeated voucher entry',()=>{
  const closed=serviceFaq({'assistant.gates':'{"mix_match":false}'},{},null)
  assert.doesNotMatch(closed['faq2.package.paint.a0'],/Mix|Ella/)
  assert.doesNotMatch(closed['faq2.purchase.price.a0'],/₪/)
  for(const price of [505,575]){
    const faq=serviceFaq({},{ella:true},price)
    assert.match(faq['faq2.package.paint.a0'],/ארבעה.*דוגמת צבע/)
    assert.match(faq['faq2.package.different-room.a0'],/אינה תכנית/)
    assert.ok(faq['faq2.purchase.price.a0'].includes(price+' ₪'))
    assert.match(faq['faq2.purchase.price.a0'],/חד-פעמית/)
  }
  assert.match(sharedSources({'faq2.package.paint.a0':'נוסח מהניהול'},{},null),/נוסח מהניהול/)
  assert.match(faqText(),/נשמר ומוחל אוטומטית/)
  assert.match(direct('איך מממשים שובר?'),/מועדים שונים/)
})
