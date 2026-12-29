import {test} from 'node:test'
import assert from 'node:assert/strict'
import {extractProductFacts} from '../src/lib/productFacts.js'
test('reads single exact offer and real product measurements; leaves absent facts blank',()=>{
 const d=extractProductFacts('<script type="application/ld+json">'+JSON.stringify({'@graph':[{'@type':'Product',name:'Alma',sku:'A1',width:{value:1200,unitCode:'MMT'},material:'wood',offers:{'@type':'Offer',price:'22.50',priceCurrency:'ILS',availability:'https://schema.org/InStock'},aggregateRating:{ratingValue:4.2,reviewCount:15}}]})+'</script>','https://test.example/item')
 assert.equal(d.title,'Alma');assert.equal(d.price,'22.50');assert.equal(d.facts.width,'120');assert.equal(d.available,true);assert.equal(d.facts.reviews,'15');assert.equal(d.facts.height,'')
})
test('aggregate offers are not exact SKU prices; unknown stock remains unknown',()=>{
 const d=extractProductFacts('<script type="application/ld+json">{"@type":"Product","offers":{"@type":"AggregateOffer","lowPrice":2,"highPrice":25}}</script>','https://test.example/item')
 assert.equal(d.price,'');assert.equal(d.available,null)
})

test('lighting specification is read as the supplier lists it, and suitability for Israel is never derived', async () => {
  const { lightingSpec } = await import('../src/lib/productFacts.js')
  assert.deepEqual(lightingSpec([['Voltage', '90-260V'], ['Frequency', '50Hz'], ['Base Type', 'E27'], ['Color Temperature', '3000K'], ['Wattage', '12W'], ['Voltage', '']]), { voltage: '90-260V', frequency: '50Hz', connector: 'E27', colorTemp: '3000K' })
  const { parseProductHtml } = await import('../src/lib/productInfo.js')
  const { facts } = parseProductHtml('<title>Lamp</title><script>{"attrName":"Voltage","attrValue":"110-240V"},{"attrName":"Base Type","attrValue":"E14"}</script>', 'https://shop.example/1')
  assert.deepEqual([facts.voltage, facts.connector, facts.israelFit], ['110-240V', 'E14', undefined])
})
