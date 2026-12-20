import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sealPreview, openPreview } from '../src/lib/previewLock.js'
const rooms = [{packageId:'a',wallDesignOption:'paint'},{packageId:'b',wallDesignOption:'covering'}]
const snapshots = [{id:'a',heroImage:'private-render',shoppingCategories:[{items:['x']}]},{id:'b',heroImage:'other'}]
const secret = 'test-secret'
test('preview lock preserves exact ordered snapshots and does not expose images',()=>{
  const token=sealPreview(rooms,snapshots,secret,100)
  assert(!token.includes('private-render'))
  assert.deepEqual(openPreview(token,rooms,secret,101),snapshots)
})
test('preview lock rejects tampering, expiration, changed wall, changed order and wrong key',()=>{
  const token=sealPreview(rooms,snapshots,secret,100)
  for(const [t,r,k,n] of [[token.slice(0,10)+(token[10]==='A'?'B':'A')+token.slice(11),rooms,secret,101],[token,rooms,secret,8*86400000],[token,[{...rooms[0],wallDesignOption:'covering'},rooms[1]],secret,101],[token,[...rooms].reverse(),secret,101],[token,rooms,'wrong',101]]) {
    assert.throws(()=>openPreview(t,r,k,n))
  }
})
