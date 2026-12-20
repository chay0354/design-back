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
