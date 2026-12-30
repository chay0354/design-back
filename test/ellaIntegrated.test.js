import test from 'node:test'
import assert from 'node:assert/strict'
import { addGap, normalizeGap, gapsView, updateGap } from '../src/lib/ella/improvement.js'
import { createGapRecord, decide, knowledge, recordQA, publishRecord, publishedRecords, withdrawRecord } from '../src/lib/ella/ella.js'
import { preflight, cleanProfile, emptyRoom, bedDimensions } from '../src/lib/yourRoom.js'
import { answerScenario, SCENARIOS } from '../src/lib/ella/qa.js'

test('integrated: gap aggregation contains fixed templates only, no raw customer data',()=>{
  const raw={intent:'design',topic_key:'design_other',reason_code:'NO_APPROVED_GUIDANCE',name:'PRIVATE',user_id:'PRIVATE',age:7,photo:'PRIVATE'}
  const gap=normalizeGap(raw)
  assert.ok(gap)
  assert.equal(normalizeGap({...raw,intent:'offtopic'}),null)
  assert.equal(normalizeGap({...raw,reason_code:'MISSING_MEASUREMENT'}),null)
  const state=addGap(addGap({},gap,'2026-12-30'),gap,'2026-12-30')
  assert.equal(gapsView(state)[0].aggregate_occurrence_count,2)
  assert.doesNotMatch(JSON.stringify(state),/PRIVATE|user_id|photo|"age"/)
  assert.equal(updateGap(state,gapsView(state)[0].gap_id,{status:'resolved'},[]),null)
})
test('integrated: professional approval, QA and publication are separate, with rollback',()=>{
  const ID='SAFE-01'
  let r=knowledge().find(x=>x.id===ID)
  let s=decide({},ID,{status:'approved',revision:r.revision},'studio')
  assert.equal(publishedRecords(s).length,0)
  assert.equal(publishRecord(s,ID,{revision:r.revision,sourceVerified:true,aclVerified:true},'studio'),null)
  s=recordQA(s,ID,r.revision,{pass:true,sourceUsed:true})
  s=publishRecord(s,ID,{revision:r.revision,sourceVerified:true,aclVerified:true},'studio')
  const first=publishedRecords(s)[0]
  s=decide(s,ID,{text:'synthetic test draft only',revision:r.revision},'studio')
  r=knowledge(s).find(x=>x.id===ID)
  assert.equal(publishedRecords(s)[0].text,first.text)
  assert.equal(recordQA(s,ID,first.revision,{pass:true,sourceUsed:true}),null)
  s=decide(s,ID,{status:'approved',revision:r.revision},'studio')
  s=recordQA(s,ID,r.revision,{pass:true,sourceUsed:true})
  s=publishRecord(s,ID,{revision:r.revision,sourceVerified:true,aclVerified:true},'studio')
  s=withdrawRecord(s,ID,r.revision,true)
  assert.equal(publishedRecords(s)[0].text,first.text)
})
test('integrated: actual bed dimensions override estimates; no unsafe high bed, no layout guarantee from a photo',()=>{
  assert.equal(bedDimensions('teen').width,130)
  assert.equal(bedDimensions('single',{width:105,length:215}).width,105)
  const room={...emptyRoom(),photo:{source:'personal',path:'private'},profile:cleanProfile({scenario:'changes',skip:true,layout:'change',beds:[{mode:'suggest',type:'single'}]},1)}
  assert.equal(preflight(room,[7]).status,'APPROX_VISUAL_ONLY')
  room.profile=cleanProfile({scenario:'changes',skip:true,beds:[{mode:'suggest',type:'bunk'}]},1)
  assert.equal(preflight(room,[4]).status,'UNSUPPORTED')
  room.profile=cleanProfile({scenario:'new',skip:true,beds:[{type:'recommend'}]},1)
  assert.equal(preflight(room,[null]).status,'NEEDS_INPUT')
})
test('integrated: all 52 new acceptance cases are present without duplicate IDs; integration cannot pass via text AI',async()=>{
  assert.equal(SCENARIOS.length,471)
  assert.equal(new Set(SCENARIOS.map(s=>s.id)).size,471)
  const scenario=SCENARIOS.find(s=>s.id==='Q01')
  const result=await answerScenario(scenario,{generate:()=>assert.fail('AI must not be invoked for integration QA')})
  assert.equal(result.status,'BLOCKED')
  assert.equal(result.pass,false)
})
test('integrated: a new gap record starts empty, unique and not published',()=>{
  const gap=normalizeGap({intent:'design',topic_key:'design_other',reason_code:'NO_APPROVED_GUIDANCE'})
  const state=createGapRecord({},gap)
  assert.equal(knowledge(state).length,57)
  assert.equal(knowledge(createGapRecord(state,gap)).length,57)
  assert.equal(publishedRecords(state).length,0)
  const r=knowledge(state).at(-1)
  assert.equal(decide(state,r.id,{revision:r.revision,status:'approved'},'studio'),null)
})
test('integrated: measured geometry requires actual footprints and checks clearances, not generated pixels',()=>{
  const profile=cleanProfile({scenario:'changes',layout:'change',length:400,width:400,beds:[{mode:'suggest',type:'single',actual:{width:90,length:200}}],geometry:{complete:true,furniture:[{x:0,y:0,width:90,length:200,bedIndex:0}],openings:[{x:300,y:0,width:90,length:90}],operations:[{x:100,y:0,width:60,length:200}],passages:[{use:'central_free_space',width:120}]}},1)
  const room={...emptyRoom(),profile,photo:{source:'personal',path:'private'}}
  assert.equal(preflight(room,[7]).status,'MEASURED_INPUT_CHECKED')
  profile.geometry.passages[0].width=65
  assert.equal(preflight(room,[7]).status,'UNSUPPORTED')
  profile.geometry.passages=[]
  assert.equal(preflight(room,[7]).status,'APPROX_VISUAL_ONLY')
})

test('partial measurements: opposite beds preserve the real gap and collisions still block',()=>{
  const profile=cleanProfile({scenario:'existing',width:300,length:400,geometry:{
    furniture:[{x:0,y:0,width:90,length:200,bedIndex:0},{x:210,y:0,width:90,length:200,bedIndex:1}]
  }},2)
  const room={...emptyRoom(),profile,photo:{source:'personal'}}
  const assessment=preflight(room,[8,9])
  assert.equal(assessment.status,'APPROX_VISUAL_ONLY')
  assert.equal(assessment.clearances[0].actual,120)
  assert.equal(assessment.clearances[0].comfortable,true)
  profile.geometry.furniture[1].x=50
  assert.equal(preflight(room,[8,9]).status,'UNSUPPORTED')
  room.photo={source:'sample',sample:'two-beds'}
  assert.equal(preflight(room,[8,9]).status,'APPROX_VISUAL_ONLY')
})

import {observe,report,syntheticResult} from '../src/lib/ella/improvement.js'
test('anonymous retry window, publication comparison and evidence-bound closure',()=>{
 const gap=normalizeGap({intent:'design',topic_key:'styling',reason_code:'NO_APPROVED_GUIDANCE'})
 const event='facade00-0000-4000-8000-000000000001'
 const input={event,version:'one',gap,fallback:'missing_measurement'}
 const first=observe({},input)
 assert.equal(observe(first,input),first)
 assert.ok(!JSON.stringify(first).includes(event))
 const id=gapsView(first)[0].gap_id
 const record={id:'TEXTILE-01',revision:'1',publishedRevision:'1',publishedAt:'2026-12-30',qa:{pass:true,evidence:'OK',hash:'x'}}
 const closing={linkedRecord:record.id,reason:'VERIFIED_PUBLICATION',status:'resolved',revision:'1'}
 assert.equal(updateGap(first,id,closing,[record]),null)
 record.runtimeQA={revision:'1',pass:true,sourceUsed:true,at:'2026-12-30'}
 const next=updateGap(first,id,closing,[record])
 const final=observe(next,{version:'two',publications:[record],fallback:'private input'})
 assert.equal(report(final).trends[0].before,1)
 assert.equal(report(final).trends[0].after,0)
 assert.ok(!JSON.stringify(final).includes('private input'))
})
test('only same-suite synthetic results compare; no replies persisted',()=>{
 const run=(s,revision,status,suite)=>syntheticResult(s,[{id:'r',revision}],{id:'Q01'},{status,pass:status==='PASS',reply:'private input'},suite)
 const state=run(run(run({},1,'PASS','a'),2,'FAIL','b'),3,'FAIL','a')
 assert.deepEqual(report(state).synthetic[2].regressed,['Q01'])
 assert.ok(!JSON.stringify(state).includes('private input'))
 const stats=observe({},{version:'v',rejected:['sameRoom, bedsOk','other private reason']})
 assert.equal(report(stats).metrics[0].attempts,2)
 assert.deepEqual(report(stats).metrics[0].rejections,{sameRoom:1,bedsOk:1,other:1})
})
test('catalog correction must be routed and manually verified at source',()=>{
 const gap=normalizeGap({intent:'catalog',topic_key:'product_data',reason_code:'UNVERIFIED_PRODUCT_DATA'})
 const initial=addGap({},gap)
 const id=gapsView(initial)[0].gap_id
 const action={status:'resolved',reason:'BUILDER_VERIFIED',verified:true}
 assert.equal(updateGap(initial,id,action,[]),null)
 const routed=updateGap(initial,id,{status:'routed_to_owner'},[])
 assert.equal(updateGap(routed,id,{...action,verified:false},[]),null)
 assert.equal(updateGap(routed,id,action,[]).gaps[id].history.at(-1).evidence.manual,true)
})
