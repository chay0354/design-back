import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { aliexpressSkus, fullSizeImage, variantAffiliateLink } from '../src/lib/productVariants.js'
import { borderStats, compose, isPlainBackground, isWhiteBackground, maskFromBox, plainBackgroundMask, whiteMask } from '../src/lib/productImageProcess.js'
import { needsPreparing, PREPARE_SINCE } from '../src/lib/studioPrepare.js'

const withFetch = async (handler, fn) => {
  const original = globalThis.fetch
  globalThis.fetch = handler
  try {
    return await fn()
  } finally {
    globalThis.fetch = original
  }
}
const keys = () => {
  process.env.ALIEXPRESS_APP_KEY = '1'
  process.env.ALIEXPRESS_APP_SECRET = 's'
  process.env.ALIEXPRESS_TRACKING_ID = 't'
}

test('thumbnails become the full-size AliExpress picture', () => {
  assert.equal(fullSizeImage('//ae-pic-a1.aliexpress-media.com/kf/Sabc.jpg_50x50.jpg'), 'https://ae-pic-a1.aliexpress-media.com/kf/Sabc.jpg')
  assert.equal(fullSizeImage('https://ae-pic-a1.aliexpress-media.com/kf/Sabc.png_640x640.png'), 'https://ae-pic-a1.aliexpress-media.com/kf/Sabc.png')
  assert.equal(fullSizeImage('https://x/kf/S1.jpg.avif'), 'https://x/kf/S1.jpg')
})

test('models come from the SKU API with name, color, size, picture and price', async () => {
  keys()
  const response = {
    aliexpress_affiliate_product_sku_detail_get_response: {
      result: {
        ae_item_sku_info: {
          traffic_sku_info_list: [
            { sku_id: '12000001', sale_price: '42.10', sku_image_link: 'https://ae-pic-a1.aliexpress-media.com/kf/Sgreen.jpg_220x220.jpg', ae_sku_property_dtos: [{ sku_property_name: 'Color', property_value_definition_name: 'Sage Green' }, { sku_property_name: 'Size', sku_property_value: '30x50cm' }] },
            { sku_id: '12000002', sale_price: '39.90', sku_attr: '14:193#Pink;5:100014064#45x45cm' },
            { sku_id: '12000001' },
          ],
        },
      },
    },
  }
  const models = await withFetch(async () => ({ ok: true, json: async () => response }), () => aliexpressSkus('1005'))
  assert.equal(models.length, 2)
  assert.deepEqual(models[0], { skuId: '12000001', name: 'Sage Green · 30x50cm', color: 'Sage Green', size: '30x50cm', image: 'https://ae-pic-a1.aliexpress-media.com/kf/Sgreen.jpg', price: '42.10', available: null, currency:'', deliveryIsrael:false })
  assert.equal(models[1].name, 'Pink · 45x45cm')
  assert.equal(models[1].price, '39.90')
})

test('no permission for the SKU API is reported, not thrown', async () => {
  keys()
  const denied = { error_response: { code: 'InsufficientPermission', msg: 'App does not have permission to access this api' } }
  const models = await withFetch(async () => ({ ok: true, json: async () => denied }), () => aliexpressSkus('1005'))
  assert.equal(models, null)
})

test('the affiliate link keeps the chosen model (sku_id) and the redirect is checked', async () => {
  keys()
  const calls = []
  const result = await withFetch(async (url, init) => {
    calls.push(String(url))
    if (String(url).includes('api-sg.aliexpress.com')) {
      const source = new URLSearchParams(init.body).get('source_values')
      return { ok: true, json: async () => ({ r: { promotion_link: 'https://s.click.aliexpress.com/e/_abc', source_value: source } }) }
    }
    return { headers: new Map([['location', 'https://aliexpress.com/item/1005.html?sku_id=12000001&aff_fsk=x']]) }
  }, () => variantAffiliateLink('https://he.aliexpress.com/item/1005.html?spm=1', '12000001'))
  assert.equal(result.source, 'https://www.aliexpress.com/item/1005.html?sku_id=12000001')
  assert.equal(result.affiliateLink, 'https://s.click.aliexpress.com/e/_abc')
  assert.equal(result.status, 'converted')
  assert.equal(result.keepsVariant, true)
  assert.equal(calls.length, 2)
})

/** A synthetic photo: a dark square product on a given background. */
async function photo(background) {
  const width = 200
  const height = 160
  const product = await sharp({ create: { width: 60, height: 80, channels: 3, background: '#4a6b3a' } }).png().toBuffer()
  const data = await sharp({ create: { width, height, channels: 3, background } }).composite([{ input: product, left: 30, top: 40 }]).removeAlpha().raw().toBuffer()
  return { data, info: { width, height, channels: 3 } }
}

test('a photo already on white is recognised and only centred', async () => {
  const raw = await photo('#ffffff')
  const stats = borderStats(raw)
  assert.ok(isWhiteBackground(stats))
  const { buffer } = await compose(raw, whiteMask(raw), { keepAll: true })
  const meta = await sharp(buffer).metadata()
  assert.equal(meta.width, 1200)
  assert.equal(meta.height, 1200)
  const { data } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true })
  const at = (x, y) => [...data.subarray((y * 1200 + x) * 3, (y * 1200 + x) * 3 + 3)]
  assert.deepEqual(at(5, 5), [255, 255, 255])
  // The product sits in the middle and keeps its color.
  const [r, g, b] = at(600, 600)
  assert.ok(Math.abs(r - 0x4a) < 6 && Math.abs(g - 0x6b) < 6 && Math.abs(b - 0x3a) < 6)
})

test('a plain colored background is removed and becomes white, the product unchanged', async () => {
  const raw = await photo('#c9c4bd')
  const stats = borderStats(raw)
  assert.ok(!isWhiteBackground(stats) && isPlainBackground(stats))
  const mask = plainBackgroundMask(raw, stats)
  assert.equal(mask[0], 0)
  assert.equal(mask[60 * 200 + 50], 255)
  const { buffer, share } = await compose(raw, mask)
  assert.ok(share > 0.1 && share < 0.2)
  const { data } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true })
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255])
  const mid = (600 * 1200 + 600) * 3
  assert.ok(Math.abs(data[mid] - 0x4a) < 6)
})

test('a segmentation box mask is placed on the full photo', async () => {
  const boxPng = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#ffffff' } }).png().toBuffer()
  const mask = await maskFromBox({ box_2d: [250, 500, 750, 1000], mask: 'data:image/png;base64,' + boxPng.toString('base64') }, 100, 100)
  assert.equal(mask[0], 0)
  assert.equal(mask[50 * 100 + 75], 255)
  assert.equal(mask[10 * 100 + 75], 0)
})

test('only new products waiting for a photo are prepared in the background', () => {
  const later = new Date(Date.parse(PREPARE_SINCE) + 1000).toISOString()
  assert.ok(needsPreparing({ kind: 'product', createdAt: later, image: 'https://x/1.jpg', facts: {} }))
  assert.ok(!needsPreparing({ kind: 'product', createdAt: '2026-01-01T00:00:00Z', image: 'https://x/1.jpg', facts: {} }))
  assert.ok(!needsPreparing({ kind: 'product', createdAt: later, image: 'https://x/1.jpg', facts: { imageState: 'done' } }))
  assert.ok(!needsPreparing({ kind: 'note', createdAt: later, image: 'https://x/1.jpg' }))
})
