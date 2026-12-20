import {test} from 'node:test'
import assert from 'node:assert/strict'
import {recommendationReport} from '../src/lib/studioReport.js'
test('recommendations learn from votes but never include rejected products',()=>{
 const items=[{id:'ok',kind:'product',supplier:'A',price:'50',image:'pic'},{id:'reject',kind:'product',supplier:'B'},{id:'first',kind:'product',supplier:'A'},{id:'last',kind:'product',supplier:'B'},{id:'image',kind:'image',supplier:'A'}]
 const report=recommendationReport(items,{ok:{status:'approved',category:'מנורה'},reject:{status:'rejected'}})
 assert.deepEqual(report.candidateIds,['first','last']);assert.equal(report.products,4)
 assert.equal(report.missingPrices,3);assert.equal(report.counts[0].approved,1)
})
