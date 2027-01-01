import test from 'node:test'
import assert from 'node:assert/strict'
import {DNA,DNA_VERSION,hardRejection,queueState,variantIdentity,supplierIssues} from '../src/lib/curationDna.js'
const model={title:'Woodland art',url:'https://www.aliexpress.com/item/123456.html',image:'https://ae01.alicdn.com/test.jpg',facts:{productId:'123456',skuId:'123',variantPrice:'50',currency:'ILS',variantSize:'30 x 40 cm',availability:'in',marketDelivery:'verified_match',checkedAt:'2027-01-01',source:'verified supplier'}}
const good={fit:9,photoVerified:true,relevant:true,imageKind:'product'}
test('DNA baseline does not require votes; tags allow richer styles and reject irrelevant items',()=>{
 assert.match(DNA,/Timeless/);assert.match(DNA,/Whimsical/);assert.match(DNA_VERSION,/1.4/)
 assert.ok(hardRejection('Neptune plush keychain'))
 assert.ok(hardRejection('wall switch sticker'))
 assert.ok(hardRejection('adult bedroom poster',{age:'0-2'}))
 assert.equal(hardRejection('muted space art',{age:'0-2'}),'')
})
test('visual gate never falls back to popularity; incorrect image and low fit rejected',()=>{
 assert.equal(queueState({...model,purchases:100000},'תמונות',null).state,'verify')
 assert.equal(queueState(model,'תמונות',{...good,imageKind:'spec'}).state,'rejected')
 assert.equal(queueState(model,'תמונות',{...good,fit:6}).state,'rejected')
 assert.equal(queueState(model,'תמונות',good,10).state,'rejected')
 assert.equal(queueState(model,'תמונות',good,8).state,'qualified')
})
test('exact SKU, verified delivery, currency, stock, dimensions and lighting spec are not inferred',()=>{
 for(const field of ['skuId','marketDelivery','variantPrice','currency','variantSize','availability','checkedAt']){
  const p={...model,facts:{...model.facts,[field]:''}}
  assert.equal(queueState(p,'תמונות',good).state,'verify',field)
 }
 assert.ok(supplierIssues(model,'מנורה').includes('מפרט ותאימות חשמל ובטיחות'))
 const a={productKey:'aliexpress:123456:123',facts:{productId:'123456',skuId:'123'}}
 const b={...a,facts:{...a.facts,skuId:'124'}}
 assert.notEqual(variantIdentity(a),variantIdentity(b))
})
