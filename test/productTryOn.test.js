import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { collectProductImages, fetchProductImage, normalizeImage } from '../src/lib/roomVisualizer.js'

const solid = (format) =>
  sharp({ create: { width: 40, height: 30, channels: 4, background: { r: 200, g: 120, b: 80, alpha: 0.5 } } })[format]().toBuffer()

test('collectProductImages finds item.image and item.images in nested package data', () => {
  const urls = collectProductImages([
    { shoppingCategories: [{ items: [{ image: 'https://a.example/1.jpg', images: ['https://a.example/2.jpg', '/local.svg'] }] }] },
    { products: { master: { base: [{ image: '/assets/x.svg' }, { image: ' https://b.example/3.png ' }] } } },
  ])
  assert.deepEqual([...urls].sort(), ['https://a.example/1.jpg', 'https://a.example/2.jpg', 'https://b.example/3.png'])
})

test('normalizeImage turns webp, png with transparency and avif into a jpeg', async () => {
  for (const format of ['webp', 'png', 'avif', 'gif']) {
    const out = await normalizeImage(await solid(format))
    assert.equal(out.mimeType, 'image/jpeg')
    const meta = await sharp(Buffer.from(out.data, 'base64')).metadata()
    assert.equal(meta.format, 'jpeg', format)
  }
})

test('normalizeImage rejects data that is not an image', async () => {
  await assert.rejects(() => normalizeImage(Buffer.from('<html>blocked</html>')), /פורמט/)
})

test('fetchProductImage retries with other headers when the shop blocks the first request', async (t) => {
  const avif = await solid('avif')
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push(init.headers)
    if (calls.length === 1) return new Response('denied', { status: 403 })
    return new Response(avif, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
  })
  const out = await fetchProductImage('https://shop.example/p.jpg')
  assert.equal(calls.length, 2)
  assert.equal(out.mimeType, 'image/jpeg')
})

test('fetchProductImage explains when the shop never serves the image', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('denied', { status: 403 }))
  await assert.rejects(() => fetchProductImage('https://shop.example/p.jpg'), /החנות \(403\)/)
})
