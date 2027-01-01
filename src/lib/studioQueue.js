import { randomUUID } from 'node:crypto'
import { HttpError } from './http.js'
const KEY='studio_generation_queue_v1'
const pending = j=>j.status==='queued'||j.status==='running'
const expiry=7*86400000
async function raw(db){
  const {data,error}=await db.from('app_settings').select('value').eq('key',KEY).maybeSingle()
  if(error)throw error
  return data?.value||{revision:'',jobs:[]}
}
async function update(db,fn,now=Date.now()){
  for(let i=0;i<6;i++){
    const state=await raw(db)
    const jobs=(state.jobs||[]).filter(j=>now-j.createdAt<30*86400000).map(j=>{
      if(j.status==='running'&&now-j.startedAt>180000)return {...j,status:'failed',error:'הפעולה הופסקה או פגה; יש לבדוק שימוש לפני ניסיון חדש',finishedAt:now}
      if(j.status==='queued'&&now-j.createdAt>expiry)return {...j,status:'cancelled',error:'תוקף אישור ההרצה פג',finishedAt:now}
      return {...j}
    })
    const value=fn(jobs)
    while(jobs.length>80){const last=jobs.findLastIndex(j=>!pending(j));if(last<0)break;jobs.splice(last,1)}
    const row={value:{revision:randomUUID(),jobs},updated_at:new Date(now).toISOString()}
    const table=db.from('app_settings')
    const q=state.revision?table.update(row).eq('key',KEY).eq('value->>revision',state.revision):table.insert({...row,key:KEY})
    const {data,error}=await q.select('key').maybeSingle()
    if(error&&error.code!=='23505')throw error
    if(data)return value
  }
  throw new HttpError(409,'התור מתעדכן. נסו שוב.')
}
export function validateQueueJobs(body, estimate){
  const jobs=body?.jobs
  if(body?.confirmed!==true||!Array.isArray(jobs)||!jobs.length||jobs.length>6)throw new HttpError(400,'נדרש אישור מפורש לעד שש פעולות')
  if(!Number.isFinite(estimate)||estimate<=0)throw new HttpError(409,'עלות מנוע לא מוגדרת')
  const types=['studio-render','studio-angle','studio-teaser','touchup']
  const normalized=jobs.map(j=>{
    const input=j?.input
    if(typeof j?.boardId!=='string'||j.boardId.length>80||typeof j.fingerprint!=='string'||j.fingerprint.length>160||!types.includes(input?.mode)||typeof input.sourceUrl!=='string'||(input.mode!=='studio-render'&&!input.sourceUrl)||input.sourceUrl.length>2000||!Array.isArray(input.refs?.extra)||input.refs.extra.length>12||input.refs.extra.length===0||input.refs.extra.some(x=>typeof x!=='string'||x.length>2000)||!input.scale||JSON.stringify(input).length>35000)throw new HttpError(400,'נתוני הפקה לא תקינים')
    if(input.mode==='studio-render'&&(typeof input.refs.moodboard?.url!=='string'||!/^[0-9a-f]{64}$/.test(String(input.refs.moodboard?.sha256||''))))throw new HttpError(400,'תמונת המודבורד לא צורפה לבקשת ההדמיה. יש לרענן את הסטודיו ולייצא שוב.')
    const kind=input.mode==='studio-teaser'?'teaser':input.mode==='studio-angle'?'angle':input.mode==='touchup'?'touchup':'render'
    if(kind==='angle'&&![1,2,3].includes(j.angle))throw new HttpError(400,'זווית לא תקינה')
    const cost=kind==='teaser'?0:estimate
    return {boardId:j.boardId,fingerprint:j.fingerprint,kind,angle:j.angle||null,input:{...input,refs:{...input.refs,studio:true}},estimatedUsd:cost}
  })
  const total=normalized.reduce((sum,j)=>sum+j.estimatedUsd,0)
  if(!Number.isFinite(body.maxEstimatedUsd)||body.maxEstimatedUsd+1e-9<total)throw new HttpError(409,'אומדן העלות השתנה; יש לאשר מחדש')
  return normalized
}
export async function enqueueStudioJobs(db,body,estimate,now=Date.now()){
  const inputs=validateQueueJobs(body,estimate)
  return update(db,jobs=>{
    if(jobs.filter(pending).length+inputs.length>18)throw new HttpError(409,'תור ההפקה מלא')
    const result=[]
    for(const input of inputs){
      const duplicate=jobs.find(j=>(pending(j)||j.status==='done')&&j.boardId===input.boardId&&j.fingerprint===input.fingerprint&&j.kind===input.kind&&j.angle===input.angle)
      if(duplicate){result.push(duplicate);continue}
      const job={...input,id:randomUUID(),createdAt:now,status:'queued'}
      jobs.push(job);result.push(job)
    }
    return result
  },now)
}
export async function studioQueue(db){return (await raw(db)).jobs||[]}
export async function cancelStudioJob(db,id){return update(db,jobs=>{const job=jobs.find(j=>j.id===id);if(!job||job.status!=='queued')throw new HttpError(409,'רק משימה שממתינה ניתנת לביטול');job.status='cancelled';job.finishedAt=Date.now();return job})}
export async function runStudioJob(db,{estimate,produce},now=Date.now()){
  const job=await update(db,jobs=>{
    // One background image at a time. A timeout must never automatically charge twice.
    if(jobs.some(j=>j.status==='running'))return null
    const next=jobs.find(j=>j.status==='queued')
    if(!next)return null
    next.status='running';next.startedAt=now;return {...next}
  },now)
  if(!job)return {skipped:true}
  let result,error
  try{
    if(job.estimatedUsd>0&&estimate>job.estimatedUsd+1e-9)throw new Error('עלות מנוע ההדמיה עלתה. נדרש אישור חדש.')
    result=await produce(job)
    if(!result?.url)throw new Error('לא התקבלה תמונה')
  }catch(e){error=String(e?.message||e).slice(0,500)}
  await update(db,jobs=>{
    const current=jobs.find(j=>j.id===job.id)
    if(current?.status==='running')Object.assign(current,{status:error?'failed':'done',error:error||'',url:result?.url||'',model:result?.model||'',finishedAt:Date.now()})
  })
  return {id:job.id,status:error?'failed':'done'}
}
