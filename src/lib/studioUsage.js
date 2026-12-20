import { randomUUID } from 'node:crypto'
import { HttpError } from './http.js'

const KEY = 'studio_ai_usage_v1'
const WINDOW_MS = 5 * 60_000
const RETENTION_MS = 30 * 86400_000
const LIMIT = 8
const IN_FLIGHT = 2

async function getRow(db) {
  const {data,error} = await db.from('app_settings').select('value').eq('key',KEY).maybeSingle()
  if(error) throw error
  return data?.value || {revision:'',entries:[]}
}

async function change(db, fn) {
  for(let attempt=0;attempt<5;attempt++){
    const prior=await getRow(db)
    const entries=(prior.entries||[]).filter(e=>Date.now()-e.startedAt<RETENTION_MS).slice(0,499)
    const result=fn(entries)
    const row={value:{revision:randomUUID(),entries},updated_at:new Date().toISOString()}
    const table=db.from('app_settings')
    const query=prior.revision ? table.update(row).eq('key',KEY).eq('value->>revision',prior.revision) : table.insert({key:KEY,...row})
    const {data,error}=await query.select('key').maybeSingle()
    if(error&&error.code!=='23505')throw error
    if(data)return result
  }
  throw new HttpError(409,'יומן הסטודיו מתעדכן. נסו שוב בעוד רגע.')
}

export async function reserveStudioUsage(db, kind, estimatedUsd=null, now=Date.now()) {
  return change(db,entries=>{
    const paid=kind!=='teaser'
    const recent=entries.filter(e=>e.paid&&now-e.startedAt<WINDOW_MS)
    // Expired running records are retained for audit but do not block new jobs.
    if(paid&&(recent.length>=LIMIT||recent.filter(e=>e.status==='running'&&now-e.startedAt<150_000).length>=IN_FLIGHT))throw new HttpError(429,'הסטודיו הגיע למגבלת יצירת ה-AI. המתינו מספר דקות ונסו שוב.')
    const id=randomUUID()
    entries.unshift({id,kind,paid,estimatedUsd:paid&&Number.isFinite(estimatedUsd)&&estimatedUsd>0?estimatedUsd:null,startedAt:now,status:'running'})
    return id
  })
}

export async function finishStudioUsage(db,id,status,model='') {
  return change(db,entries=>{
    const e=entries.find(x=>x.id===id)
    if(e&&e.status==='running'){e.status=status;e.finishedAt=Date.now();e.model=String(model||'').slice(0,120)}
  })
}
export async function withStudioUsage(db, kind, estimatedUsd, work) {
  const id=await reserveStudioUsage(db,kind,estimatedUsd)
  try{
    const result=await work()
    await finishStudioUsage(db,id,'done',result?.model).catch(e=>console.warn('Studio usage completion log',e?.message))
    return result
  }catch(error){
    await finishStudioUsage(db,id,'failed').catch(e=>console.warn('Studio usage failure log',e?.message))
    throw error
  }
}
export async function studioUsageReport(db){
  const row=await getRow(db)
  const today=(row.entries||[]).filter(e=>Date.now()-e.startedAt<=86400_000)
  return {attempts:today.filter(e=>e.paid).length,completed:today.filter(e=>e.paid&&e.status==='done').length,failed:today.filter(e=>e.paid&&e.status==='failed').length,estimatedImageUsd:today.filter(e=>e.paid).reduce((n,e)=>n+(e.estimatedUsd||0),0),unknownEstimate:today.filter(e=>e.paid&&e.estimatedUsd===null).length,limit:{requests:LIMIT,minutes:5,concurrent:IN_FLIGHT},entries:today.slice(0,30)}
}
