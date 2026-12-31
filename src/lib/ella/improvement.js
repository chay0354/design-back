import { createHash } from 'node:crypto'
import { ELLA_RUNTIME_REVISION } from './rules.js'

// Fixed synthetic topic templates only. No model/user free text, raw question, personal identifiers or media is ever stored.
export const TOPICS = {
  existing_wall_surface: ['design','כיצד להתאים פריט קיר מהחבילה כאשר סוג המשטח אינו ידוע?','WALL-04'],
  furniture_layout: ['design','כיצד להמחיש שינוי העמדה במסגרת כללי הסטודיו?','ELLA-LAYOUT-04'],
  shared_room: ['design','כיצד לשלב פתרונות שינה בחדר משותף?','FAMILY-01'],
  styling: ['design','כיצד לשלב את פריטי החבילה בריהוט הקיים?','TEXTILE-01'],
  lighting: ['design','כיצד לשלב תאורה לפי מידע מאומת?','LIGHT-01'],
  design_other: ['design','נדרש בירור של כלל סטיילינג מקצועי.',null],
  assistant_validation: ['qa','נדרש בירור של כשל בבקרת תשובת שירות.',null],
  service_price: ['service','נדרש אימות של מחיר חבילה ממקור המערכת.',null],
  service_policy: ['service','נדרש אימות של מענה שירות במאגר B/T.',null],
  service_technical: ['service','נדרש מענה טכני משותף במאגר B/T.',null],
  product_data: ['catalog','נדרש אימות פרטי דגם, וריאציה, מחיר או קישור במקור הקטלוג.',null],
  render_quality: ['qa','נדרשת בדיקת איכות הדמיה, נאמנות או מגבלה תפעולית.',null],
  safety_review: ['safety','נדרש אימות מקצועי נוסף של כלל בטיחות.',null],
}
const reasons = { design:['NO_APPROVED_GUIDANCE','CONFLICTING_GUIDANCE'], service:['NO_APPROVED_GUIDANCE','OUTDATED_SERVICE'], catalog:['UNVERIFIED_PRODUCT_DATA'], qa:['RENDER_QA_FAILURE','ANSWER_VALIDATION_FAILURE'], safety:['CONFLICTING_GUIDANCE','NO_APPROVED_GUIDANCE'] }
export const GAP_PROMPT = `gap: null כברירת מחדל. רק פער ידע אמיתי אחרי תשובה שימושית, לא חוסר מידה, לא שאלה מחוץ לתחום, אי זכאות, בקשה חסומה או סירוב בטיחות כשלעצמו. החזירי אובייקט פנימי בלבד: {"intent":"design|service|mixed|catalog|safety","topic_key":"${Object.keys(TOPICS).join('|')}","reason_code":"${[...new Set(Object.values(reasons).flat())].join('|')}"}. בלי טקסט חופשי, מזהים או פרטים אישיים. אם מקור מאושר נותן תשובה מספקת, null. אין להבטיח שדווח פער.`
export const GAP_STATUSES = ['new','triaged','linked_to_existing','draft_new_or_update','routed_to_owner','QA_pending','resolved','dismissed']
const owners = {design:'הגר',safety:'הגר / אימות בטיחות',service:'מאגר B/T',catalog:'Builder',qa:'חי / QA'}
export function normalizeGap(raw, allowedIds = [], { operational = false, usedIds = [] } = {}) {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(TOPICS,raw.topic_key)) return null
  const [category,question,record] = TOPICS[raw.topic_key]
  if(category==='qa' ? !operational : !['design','service','mixed','catalog','safety'].includes(raw.intent)) return null
  if(category!=='qa' && raw.intent!=='mixed' && raw.intent!==category) return null
  if(!reasons[category].includes(raw.reason_code)) return null
  if(raw.reason_code==='NO_APPROVED_GUIDANCE' && record && allowedIds.includes(record) && usedIds.includes(record))return null
  return {category,topic_key:raw.topic_key,sanitized_question:question,reason_code:raw.reason_code,priority:['safety','qa'].includes(category)?'high':'review',route:owners[category],referenced_knowledge_ids:record&&allowedIds.includes(record)?[record]:[],runtime_revision:ELLA_RUNTIME_REVISION}
}
/** Period is monthly aggregate, not a timestamp of a customer message. No personal-event keys persist. */
export function addGap(state = {}, gap, at = new Date().toISOString()) {
  if(!gap) return state
  const period=at.slice(0,7); const key=createHash('sha256').update([gap.category,gap.topic_key,gap.reason_code,period].join(':')).digest('hex').slice(0,24)
  const existing=state.gaps?.[key]; const status=existing && !['resolved','dismissed'].includes(existing.status)?existing.status:'new'
  return {...state,gaps:{...(state.gaps||{}),[key]:{...gap,gap_id:key,period,status,aggregate_occurrence_count:(existing?.aggregate_occurrence_count||0)+1,linkedRecord:existing?.linkedRecord||state.tracking?.[gap.topic_key]?.id||'',history:existing?.history||[]}}}
}
export const gapsView = (state={}) => Object.values(state?.gaps||{}).sort((a,b)=>Number(b.priority==='high')-Number(a.priority==='high')||b.aggregate_occurrence_count-a.aggregate_occurrence_count)
/** Structured actions only; close only after recorded evidence or explicit already-covered rationale. */
export function updateGap(state,id,input,records,at=new Date().toISOString()) {
  const old=state.gaps?.[id]; if(!old||!GAP_STATUSES.includes(input.status))return null
  const linkedRecord=input.linkedRecord===undefined?old.linkedRecord:String(input.linkedRecord)
  const record=records.find(r=>r.id===linkedRecord)
  if(linkedRecord&&!record)return null
  if(['linked_to_existing','draft_new_or_update','QA_pending'].includes(input.status)&&!record)return null
  const professional=['design','safety'].includes(old.category)
  if(!professional && (linkedRecord||['linked_to_existing','draft_new_or_update','QA_pending'].includes(input.status)))return null
  if(input.status==='resolved'&&!professional){
    const required={catalog:'BUILDER_VERIFIED',service:'SERVICE_VERIFIED',qa:'RENDER_VERIFIED'}[old.category]
    if(old.status!=='routed_to_owner'||!required||input.reason!==required||input.verified!==true)return null
  }
  if(input.status==='resolved'&&professional){
    if(input.reason!=='VERIFIED_PUBLICATION'||!record?.publishedRevision||record.revision!==record.publishedRevision||
      !record.qa?.pass||!record.qa.evidence||record.runtimeQA?.pass!==true||record.runtimeQA.sourceUsed!==true||
      record.runtimeQA.revision!==record.revision||input.revision!==record.revision)return null
  }
  if(input.status==='dismissed'&&!['ALREADY_COVERED','NOT_A_KNOWLEDGE_GAP'].includes(input.reason))return null
  if(input.status==='dismissed'&&input.reason==='ALREADY_COVERED'&&!record?.publishedRevision)return null
  const entry={status:input.status,period:at.slice(0,7),reason:['dismissed','resolved'].includes(input.status)?input.reason:'',recordId:linkedRecord,evidence:input.status==='resolved'?(professional?{hash:record.qa.hash,checkedAt:record.runtimeQA.at,sourceUsed:true}:{checkedAt:at,manual:true}):null,revision:record?.publishedRevision||'',runtime_revision:ELLA_RUNTIME_REVISION}
  const tracking={...state.tracking}
  const tracked=tracking[old.topic_key]
  if(tracked&&linkedRecord&&tracked.id!==linkedRecord){
    tracking[old.topic_key]={id:linkedRecord,periods:tracked.id?[]:tracked.periods}
  }
  return {...state,tracking,gaps:{...state.gaps,[id]:{...old,status:input.status,linkedRecord,history:[...(old.history||[]),entry]}}}
}

// Only server-defined categories and synthetic scenario results reach the report.
const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,20)
export const versionKey = records => ELLA_RUNTIME_REVISION+' / '+fingerprint(records.map(r=>[r.id,r.revision,r.qa?.hash,r.publishedAt]))
const fallbackTypes = ['missing_measurement','personal_planning','service_unknown','safety','unverified_product','off_topic','unknown_design','unavailable']
export const fallbackPrompt = 'Include fallback in the JSON: null for a direct answer, otherwise exactly one of '+fallbackTypes.join(', ')+'. Never include customer details in this field.'
const rejectionTypes=['frame','copied the package room','sameRoom','openingsKept','furnitureOk','photoreal','onlyRequestedChanges','bedsOk','productFidelity','wallOk','noObviousRisk','physicalPlausibility','invalidQA','provider','reference','manifest','preflight']
function increment(counts,key){counts[key]=(counts[key]||0)+1}

export function observe(state, {event,version,gap,fallback,rejected,publications=[],publicAssistant=false}, at=new Date().toISOString()) {
  // Bounded retry window. Random per-action UUIDs only, never a customer or conversation key.
  const token=typeof event==='string' && /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(event)
    ? fingerprint([rejected?'render':'chat',event.toLowerCase()]) : null
  const recent=state.recent||[]
  if(token && recent.includes(token))return state
  const period=at.slice(0,7)
  const key=fingerprint([version,period])
  const row=structuredClone(state.metrics?.[key]||{version,period,answers:0,fallbacks:{},rejections:{},topics:{},attempts:0,errors:{}})
  if(rejected){
    for(const reason of rejected){
      row.attempts++
      const parts=String(reason).split(', ').filter(x=>rejectionTypes.includes(x))
      for(const part of new Set(parts.length?parts:['other']))increment(row.rejections,part)
    }
  }else{
    row.answers++
    if(fallbackTypes.includes(fallback))increment(row.fallbacks,fallback)
    if(gap)increment(row.topics,gap.topic_key)
  }
  if(gap && ['catalog','service'].includes(gap.category))increment(row.errors,gap.reason_code)
  const tracking={...state.tracking}
  if(!rejected && !publicAssistant){
    for(const [topic,track] of Object.entries(tracking)){
      const publication=publications.find(r=>r.id===track.id)
      const active=publication?.publishedAt && publication.runtimeQA?.pass && publication.runtimeQA.sourceUsed
      const phase=active ? publication.publishedAt : 'unpublished'
      const periods=[...track.periods]
      const last=periods.at(-1)
      const bucket=last?.phase===phase ? {...periods.pop()} : {phase,revision:active?publication.revision:'',answers:0,hits:0}
      bucket.answers++
      if(gap?.topic_key===topic)bucket.hits++
      tracking[topic]={...track,periods:[...periods,bucket]}
    }
  }
  if(!rejected && gap && !tracking[gap.topic_key] && ['design','safety'].includes(gap.category)){
    const id=gap.referenced_knowledge_ids[0]||''
    const initial=publications.find(r=>r.id===id && r.runtimeQA?.pass && r.runtimeQA.sourceUsed)
    tracking[gap.topic_key]={id,periods:[{phase:initial?.publishedAt||'unpublished',revision:initial?.revision||'',answers:1,hits:1}]}
  }
  const next=addGap(state,gap,at)
  return {...next,tracking,recent:token?[...recent.slice(-511),token]:recent,metrics:{...state.metrics,[key]:row}}
}

export function syntheticResult(state,records,scenario,result,suite) {
  const version=ELLA_RUNTIME_REVISION+' / '+fingerprint(records.map(r=>[r.id,r.revision,r.status,r.text,r.source,r.never,r.example,r.ageBands,r.searchTerms]))
  const key=fingerprint([version,suite])
  const results={...state.synthetic?.[key]?.results,[scenario.id]:result.status==='BLOCKED'?'BLOCKED':result.pass===true?'PASS':'FAIL'}
  const order=state.synthetic?.[key]?.order??(Object.keys(state.synthetic||{}).length+1)
  return {...state,synthetic:{...state.synthetic,[key]:{version,suite,results,order}}}
}
export const suiteKey = scenarios=>fingerprint(scenarios)
export function report(state={}) {
  const metrics=Object.values(state.metrics||{}).sort((a,b)=>a.period.localeCompare(b.period))
  const synthetic=Object.values(state.synthetic||{}).sort((a,b)=>a.order-b.order).map(({version,suite,results},i,all)=>{
    const prior=all.slice(0,i).reverse().find(r=>r.suite===suite)
    const ids=Object.keys(results)
    const shared=ids.filter(id=>prior?.results[id] && prior.results[id]!=='BLOCKED' && results[id]!=='BLOCKED')
    return {version,suite,total:ids.length,passed:ids.filter(id=>results[id]==='PASS').length,blocked:ids.filter(id=>results[id]==='BLOCKED').length,
      compared:shared.length,regressed:shared.filter(id=>prior.results[id]==='PASS'&&results[id]==='FAIL'),improved:shared.filter(id=>prior.results[id]==='FAIL'&&results[id]==='PASS')}
  })
  const trends=Object.entries(state.tracking||{}).flatMap(([topic,t])=>t.periods.flatMap((after,i)=>{
    const before=t.periods[i-1]
    if(!after.revision||!before?.answers||!after.answers)return []
    return [{question:TOPICS[topic][1],id:t.id,revision:after.revision,before:before.hits,totalBefore:before.answers,after:after.hits,totalAfter:after.answers}]
  }))
  return {metrics,synthetic,trends}
}
