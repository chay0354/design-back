import test from 'node:test'
import assert from 'node:assert/strict'
import { parseProductHtml, productKey } from '../src/lib/productInfo.js'

test('the same AliExpress product behind different links has one key', () => {
  assert.equal(productKey('https://he.aliexpress.com/item/1005008082712723.html?spm=a2g0o'), 'aliexpress:1005008082712723')
  assert.equal(productKey('https://www.aliexpress.com/item/1005008082712723.html'), 'aliexpress:1005008082712723')
  assert.equal(productKey('https://www.ikea.com/il/he/p/kallax-shelf-unit-white-80275887/'), 'ikea:80275887')
  assert.equal(productKey('https://www.next.co.il/en/style/su030670/512465#x'), 'next.co.il/en/style/su030670/512465')
})

test('product details are read from the page', () => {
  const html = `<html><head><title>x</title>
    <meta property="og:title" content="Kids Cloud Night Lamp &amp; Light">
    <meta property="og:image" content="https://ae01.alicdn.com/kf/lamp.jpg">
    <meta property="og:price:amount" content="42.90"><meta property="og:price:currency" content="ILS">
    <meta property="og:availability" content="instock"></head></html>`
  assert.deepEqual(parseProductHtml(html, 'https://he.aliexpress.com/item/1.html'), {
    variants: [],
    dimensions: '',
    title: 'Kids Cloud Night Lamp & Light',
    image: 'https://ae01.alicdn.com/kf/lamp.jpg',
    price: '42.90',
    currency: 'ILS',
    available: true,
    supplier: 'he.aliexpress.com',
  })
  assert.equal(parseProductHtml('<meta property="og:availability" content="out of stock">', 'https://x.com/p').available, false)
})

test('variants and dimensions are read when the page lists them', () => {
  const html = '<script>{"skuPropertyValues":[{"propertyValueDisplayName":"Beige"},{"propertyValueDisplayName":"Blue"},{"propertyValueDisplayName":"Beige"}],"props":[{"attrName":"Size","attrValue":"30x40cm"},{"attrName":"Material","attrValue":"Wood"}]}</script>'
  const info = parseProductHtml(html, 'https://he.aliexpress.com/item/1.html')
  assert.deepEqual(info.variants, ['Beige', 'Blue'])
  assert.equal(info.dimensions, 'Size: 30x40cm')
})
