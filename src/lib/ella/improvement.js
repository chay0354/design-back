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
  service_policy: ['service','נדרש אימות של מענה שירות במאגר B/T.',null],
  service_technical: ['service','נדרש מענה טכני משותף במאגר B/T.',null],
  product_data: ['catalog','נדרש אימות פרטי דגם, וריאציה, מחיר או קישור במקור הקטלוג.',null],
  render_quality: ['qa','נדרשת בדיקת איכות הדמיה, נאמנות או מגבלה תפעולית.',null],
  safety_review: ['safety','נדרש אימות מקצועי נוסף של כלל בטיחות.',null],
}
const reasons = { design:['NO_APPROVED_GUIDANCE','CONFLICTING_GUIDANCE'], service:['NO_APPROVED_GUIDANCE','OUTDATED_SERVICE'], catalog:['UNVERIFIED_PRODUCT_DATA'], qa:['RENDER_QA_FAILURE'], safety:['CONFLICTING_GUIDANCE','NO_APPROVED_GUIDANCE'] }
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
  return {...state,gaps:{...(state.gaps||{}),[key]:{...gap,gap_id:key,period,status,aggregate_occurrence_count:(existing?.aggregate_occurrence_count||0)+1,linkedRecord:existing?.linkedRecord||'',history:existing?.history||[]}}}
}
export const gapsView = (state={}) => Object.values(state?.gaps||{}).sort((a,b)=>Number(b.priority==='high')-Number(a.priority==='high')||b.aggregate_occurrence_count-a.aggregate_occurrence_count)
/** Structured actions only; close only after recorded evidence or explicit already-covered rationale. */
export function updateGap(state,id,input,records,at=new Date().toISOString()) {
  const old=state.gaps?.[id]; if(!old||!GAP_STATUSES.includes(input.status))return null
  const linkedRecord=input.linkedRecord===undefined?old.linkedRecord:String(input.linkedRecord)
  const record=records.find(r=>r.id===linkedRecord)
  if(linkedRecord&&!record)return null
  if(['linked_to_existing','draft_new_or_update','QA_pending'].includes(input.status)&&!record)return null
  if(input.status==='resolved'&&(!record?.publishedRevision||record.revision!==record.publishedRevision||!record.qa?.pass))return null
  if(input.status==='dismissed'&&!['ALREADY_COVERED','NOT_A_KNOWLEDGE_GAP'].includes(input.reason))return null
  if(input.status==='dismissed'&&input.reason==='ALREADY_COVERED'&&!record?.publishedRevision)return null
  const entry={status:input.status,period:at.slice(0,7),reason:input.status==='dismissed'?input.reason:'',revision:record?.publishedRevision||'',runtime_revision:ELLA_RUNTIME_REVISION}
  return {...state,gaps:{...state.gaps,[id]:{...old,status:input.status,linkedRecord,history:[...(old.history||[]),entry]}}}
}
