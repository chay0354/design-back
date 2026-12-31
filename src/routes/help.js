import { Router } from 'express'
import { getAdmin } from '../lib/supabaseAdmin.js'
import { HttpError, route } from '../lib/http.js'
import { optionalUser } from '../lib/auth.js'
import { getSetting, mutateSetting } from '../lib/settings.js'
import { normalizeGap, observe } from '../lib/ella/improvement.js'
import { PATCH_REVISION } from '../lib/assistant/knowledge.js'
import { guarded } from '../lib/assistant/guard.js'
import { assistantPrompt, suggestions, gatesFrom, liveGates, serviceFaq, sharedSources } from '../lib/assistant/prompt.js'
import { clientIp, rateLimiter } from '../lib/rateLimit.js'
import { faqText } from '../lib/assistant/faqText.js'
import { liveFeatures } from '../lib/liveFeatures.js'

/**
 * Petite Assistant — the site's customer-service bot (handoff V2, 20.12.2026).
 * Answers from the approved business knowledge (B) and the technical support module (T);
 * personal or technical issues go to the studio email only. Only a server-side entitlement check reads membership. No account data goes to the model.
 */
const router = Router()

const MAX_TURNS = 16
const MAX_CHARS = 1200
const limited = rateLimiter(30, 10 * 60 * 1000)

let textsCache = { at: 0, texts: {} }
export async function siteTexts() {
  if (Date.now() - textsCache.at < 60_000) return textsCache.texts
  try {
    const { data } = await getAdmin().from('app_packages').select('data').eq('id', 'catalog:site-texts').maybeSingle()
    textsCache = { at: Date.now(), texts: data?.data?.texts || {} }
  } catch {
    textsCache = { at: Date.now(), texts: textsCache.texts }
  }
  return textsCache.texts
}

export { faqText }
export function systemPrompt({ texts = {}, page = '', live } = {}) {
  return assistantPrompt({ texts, page, live })
}

/** What is really open now, so texts that mention it appear only then. */
router.get(
  '/live',
  route(async (_req, res) => {
    const [live,texts,price]=await Promise.all([liveFeatures(),siteTexts(),publicPrice()])
    res.set('Cache-Control', 'no-store').json({...live,serviceFaq:serviceFaq(texts,live,price)})
  }),
)

router.get(
  '/suggestions',
  route(async (req, res) => {
    const gates={...gatesFrom(await siteTexts()),...liveGates(await liveFeatures())}
    res.json({suggestions:suggestions(String(req.query.page||''),gates)})
  }),
)

router.post(
  '/chat', optionalUser,
  route(async (req, res) => {
    const raw = Array.isArray(req.body?.messages) ? req.body.messages.slice(-MAX_TURNS) : []
    const messages = raw
      .map((m) => ({ role: m?.role === 'assistant' ? 'model' : 'user', text: String(m?.text || '').trim().slice(0, MAX_CHARS) }))
      .filter((m) => m.text)
    if (!messages.length || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'נא לכתוב הודעה')
    const key = clientIp(req)
    if (limited(key)) throw new HttpError(429, 'שלחתם הרבה הודעות ברצף. נסו שוב בעוד כמה דקות')

    const texts = await siteTexts()
    const page = String(req.body?.page || '').slice(0, 120)
    // Petite Assistant says a feature is available only when it really is.
    const live = await liveFeatures()
    const gates={...gatesFrom(texts),...liveGates(live)}
    const [eligible,price]=await Promise.all([eligibility(req.user),publicPrice()])
    const result=await guarded(messages,{page,gates,price,eligible,sources:sharedSources(texts,live,price)})
    if(result.reason){
      try{
        if((await getSetting('ella'))?.improvement===true){
          const gap=result.reason==='rejected'
            ?normalizeGap({topic_key:'assistant_validation',reason_code:'ANSWER_VALIDATION_FAILURE'},[],{operational:true})
            :normalizeGap({intent:'service',topic_key:result.record==='B032'?'service_price':result.record?.startsWith('T')?'service_technical':'service_policy',reason_code:'NO_APPROVED_GUIDANCE'})
          if(gap){
            gap.runtime_revision=PATCH_REVISION
            if(/^[BT]\d{3}$/.test(result.record))gap.referenced_knowledge_ids=[result.record]
          }
          await mutateSetting('ella_improvement',s=>observe(s,{gap,publicAssistant:true,event:req.body.eventId,version:PATCH_REVISION,fallback:'service_unknown'}))
        }
      }catch{/* No private payload or transcript in logs. */}
    }
    res.set('Cache-Control','private, no-store').json({reply:result.reply})
  }),
)

export async function publicPrice(){
  try{
    const raw=await getSetting('room_price')
    if(typeof raw!=='number' && !(typeof raw==='string' && /^\d+(?:\.\d{1,2})?$/.test(raw)))return null
    const value=Number(raw)
    return Number.isFinite(value)&&value>0?value:null
  }catch{return null}
}

// Only a capability bit crosses into the public assistant. The private chat
// rechecks active rooms when opening and on every question.
async function eligibility(user){
  if(!user)return null
  try{
    const db=getAdmin()
    const profile=await db.from('petite_profiles').select('purchased_packages').eq('id',user.id).maybeSingle()
    if(profile.error||!Array.isArray(profile.data?.purchased_packages))return null
    if(!profile.data.purchased_packages.length)return false
    const orders=await db.from('order_items').select('id').eq('user_id',user.id).is('archived_at',null).in('package_id',profile.data.purchased_packages).limit(1)
    return orders.error?null:Boolean(orders.data?.length)
  }catch{return null}
}

export default router
