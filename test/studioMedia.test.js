import {test} from 'node:test'
import assert from 'node:assert/strict'
import {planStudioTeaser,STUDIO_ANGLE_PROMPT} from '../src/lib/studioMedia.js'
test('teaser creates nine product-only tiles and never includes a full-room image',()=>{
 const plan=planStudioTeaser(['/room.jpg','/lamp.jpg','/rug.jpg','/lamp.jpg'],'/room.jpg')
 assert.equal(plan.length,9)
 assert.deepEqual([...new Set(plan.map(x=>x.url))],['/lamp.jpg','/rug.jpg'])
 assert.equal(plan[0].detail,null);assert.equal(plan[1].detail,null)
 assert.ok(plan.slice(2).every(x=>Array.isArray(x.detail)&&x.detail.every(v=>v>=0&&v<=.5)))
 assert.deepEqual(planStudioTeaser(['/room.jpg'],'/room.jpg'),[])
})
test('angle prompt makes the room the authority and does not introduce a missing bed or window',()=>{
 assert.match(STUDIO_ANGLE_PROMPT,/only authority/)
 assert.match(STUDIO_ANGLE_PROMPT,/do not add it/)
 assert.match(STUDIO_ANGLE_PROMPT,/not be a crop, zoom/)
})
