import {test} from 'node:test'
import assert from 'node:assert/strict'
import {reserveStudioUsage,finishStudioUsage,withStudioUsage,studioUsageReport} from '../src/lib/studioUsage.js'
function store(){
 let row
 return {from(){
   let mode,next,expected
   return {select(){return this},eq(key,v){if(key==='value->>revision')expected=v;return this},insert(value){mode='insert';next=value;return this},update(value){mode='update';next=value;return this},maybeSingle(){
      if(mode==='insert'&&row)return {error:{code:'23505'}}
      if(mode==='update'&&row?.value.revision!==expected)return {data:null}
      if(mode)row=structuredClone(next)
      return {data:row?structuredClone(row):null}
   }}
 }}
}
test('concurrent paid requests are limited and completed jobs release slots',async()=>{
 const db=store()
 const a=await reserveStudioUsage(db,'search',null)
 const b=await reserveStudioUsage(db,'render',0.20)
 await assert.rejects(reserveStudioUsage(db,'angle',0.20),{status:429})
 await finishStudioUsage(db,a,'done')
 await finishStudioUsage(db,b,'done','model-test')
 const c=await reserveStudioUsage(db,'angle',0.20)
 await finishStudioUsage(db,c,'failed')
 const usage=await studioUsageReport(db)
 assert.equal(usage.attempts,3);assert.equal(usage.completed,2);assert.equal(usage.failed,1)
 assert.equal(usage.estimatedImageUsd,0.40);assert.equal(usage.unknownEstimate,1)
})
test('five-minute burst limit, free teaser excluded and errors recorded',async()=>{
 const db=store()
 for(let i=0;i<8;i++)await withStudioUsage(db,'search',null,async()=>({}))
 await assert.rejects(withStudioUsage(db,'render',1,async()=>{throw new Error('must never execute')}),{status:429})
 await withStudioUsage(db,'teaser',null,async()=>({model:'studio-collage'}))
 const report=await studioUsageReport(db)
 assert.equal(report.attempts,8);assert.equal(report.entries.length,9)
 const db2=store()
 await assert.rejects(withStudioUsage(db2,'search',null,async()=>{throw new Error('network')}),/network/)
 assert.equal((await studioUsageReport(db2)).failed,1)
})
