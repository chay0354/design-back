import test from 'node:test'
import assert from 'node:assert/strict'
import { searchAliexpressProducts } from '../src/lib/affiliate/aliexpress.js'

test('AliExpress search: only returned values, shipped to Israel in ILS, filtered by rating', async () => {
  Object.assign(process.env, { ALIEXPRESS_APP_KEY: 'k', ALIEXPRESS_APP_SECRET: 's', ALIEXPRESS_TRACKING_ID: 't' })
  const realFetch = globalThis.fetch
  let sent
  globalThis.fetch = async (_url, init) => {
    sent = new URLSearchParams(init.body)
    return new Response(JSON.stringify({ aliexpress_affiliate_product_query_response: { resp_result: { result: { products: { product: [
      { product_id: 1005001, product_title: 'Rattan lamp', product_main_image_url: 'https://ae01.alicdn.com/a.jpg', product_detail_url: 'https://www.aliexpress.com/item/1005001.html', target_sale_price: '89.90', target_sale_price_currency: 'ILS', evaluate_rate: '97.1%', lastest_volume: 250 },
      { product_id: 1005002, product_title: 'Cheap lamp', evaluate_rate: '80%' },
    ] } } } } }), { status: 200 })
  }
  try {
    const found = await searchAliexpressProducts('rattan lamp', { minRating: 90 })
    assert.equal(sent.get('ship_to_country'), 'IL')
    assert.equal(sent.get('target_currency'), 'ILS')
    assert.equal(sent.get('method'), 'aliexpress.affiliate.product.query')
    assert.deepEqual(found, [{ id: '1005001', title: 'Rattan lamp', image: 'https://ae01.alicdn.com/a.jpg', url: 'https://www.aliexpress.com/item/1005001.html', price: '89.90', currency: 'ILS', rating: '97.1%', purchases: '250', shop: '' }])
  } finally {
    globalThis.fetch = realFetch
    for (const k of ['ALIEXPRESS_APP_KEY', 'ALIEXPRESS_APP_SECRET', 'ALIEXPRESS_TRACKING_ID']) delete process.env[k]
  }
})
