import {test} from 'node:test'
import assert from 'node:assert/strict'
import {validateQueueJobs,enqueueStudioJobs,runStudioJob,studioQueue,cancelStudioJob} from '../src/lib/studioQueue.js'
function mock(){
 let state
 return {from(){let value,key,revision,operation='read';const q={select(){return q},eq(k,v){if(k==='value->>revision')revision=v;else key=v;return q},insert(v){operation='insert';value=v;return q},update(v){operation='update';value=v;return q},async maybeSingle(){if(operation==='read')return {data:state||null};if(operation==='insert'&&state)return {error:{code:'23505'}};if(operation==='update'&&state.value.revision!==revision)return {data:null};state=value;return {data:{key}}}};return q}}
}
const job={boardId:'board1',fingerprint:'v1',input:{sourceUrl:'/base.jpg',mode:'studio-render',refs:{extra:['/p.jpg'],moodboard:{url:'/m.jpg',sha256:'a'.repeat(64)}},scale:{id:'warm-natural'}}}
const request={confirmed:true,jobs:[job],maxEstimatedUsd:0.1}
test('queue requires authorization and current estimated budget',()=>{assert.throws(()=>validateQueueJobs({...request,confirmed:false},0.1));assert.throws(()=>validateQueueJobs(request,0.2));assert.equal(validateQueueJobs(request,0.1)[0].estimatedUsd,0.1)})
test('queue deduplicates, claims once and never retries failed generation',async()=>{
 const db=mock();await enqueueStudioJobs(db,request,0.1);await enqueueStudioJobs(db,request,0.1);assert.equal((await studioQueue(db)).length,1)
 let called=0;const ctx={estimate:0.1,produce:async()=>{called++;throw new Error('provider failure')}}
 await Promise.all([runStudioJob(db,ctx),runStudioJob(db,ctx)]);assert.equal(called,1)
 assert.equal((await studioQueue(db))[0].status,'failed');await runStudioJob(db,ctx);assert.equal(called,1)
 const [next]=await enqueueStudioJobs(db,request,0.1);await cancelStudioJob(db,next.id);await runStudioJob(db,ctx);assert.equal(called,1)
})

test('a studio render without the moodboard picture is refused; other jobs do not need it',()=>{
 const bare={...job,input:{...job.input,refs:{extra:['/p.jpg']}}}
 assert.throws(()=>validateQueueJobs({...request,jobs:[bare]},0.1),/מודבורד/)
 assert.equal(validateQueueJobs({...request,jobs:[{...bare,angle:1,input:{...bare.input,mode:'studio-angle'}}]},0.1)[0].kind,'angle')
})
