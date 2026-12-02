import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveShoppingCategories, swapThemeLink, themeLinks, versionForPackageId } from '../src/lib/themeProducts.js'

const item = (id, name, link = `https://shop/${id}`) => ({ id, name, link, image: '' })
const products = {
  version: 1,
  master: { base: [item('rug', 'שטיח'), item('stickers', 'מדבקות קיר')], magic: [item('frames', 'מסגרות')], furniture: [item('kallax', 'כוורת')] },
  layers: {
    'wall:covering': { replaced: {}, removed: ['stickers'], added: [{ section: 'magic', item: item('deco', 'קישוט מעל החיפוי') }] },
    'scale:blues': { replaced: { rug: item('rug', 'שטיח כחול', 'https://shop/blue-rug') }, removed: [], added: [] },
    'variant:blues:covering': { replaced: {}, removed: ['deco'], added: [] },
  },
  wallItems: { 'blues:covering': item('wall', 'חיפוי כחול', 'https://shop/blue-panel') },
}
const scale = { id: 'grays', colors: [{ roleLabel: 'גוון בסיס — קיר', name: 'אפור בהיר', code: '1234', hex: '#ddd' }] }
const names = (cats) => cats.map((c) => [c.category, c.items.map((i) => i.name)])

test('a paint version gets the main list and the scale wall paint first', () => {
  assert.deepEqual(names(resolveShoppingCategories(products, 'grays', 'paint', scale)), [
    ['מוצרי בסיס', ['צבע לקיר המרכזי: אפור בהיר', 'שטיח', 'מדבקות קיר']],
    ['משלימים את הקסם', ['מסגרות']],
    ['ריהוט משלים לבחירה', ['כוורת']],
  ])
})

test('covering versions drop the stickers and add the decoration; a version can undo it', () => {
  assert.deepEqual(names(resolveShoppingCategories(products, 'grays', 'covering', scale)), [
    ['מוצרי בסיס', ['שטיח']],
    ['משלימים את הקסם', ['מסגרות', 'קישוט מעל החיפוי']],
    ['ריהוט משלים לבחירה', ['כוורת']],
  ])
  assert.deepEqual(names(resolveShoppingCategories(products, 'blues', 'covering')), [
    ['מוצרי בסיס', ['חיפוי כחול', 'שטיח כחול']],
    ['משלימים את הקסם', ['מסגרות']],
    ['ריהוט משלים לבחירה', ['כוורת']],
  ])
})

test('a replacement for one scale does not change the others', () => {
  const grays = resolveShoppingCategories(products, 'grays', 'paint', scale)
  assert.equal(grays[0].items.find((i) => i.name.startsWith('שטיח')).link, 'https://shop/rug')
})

test('package ids map to their theme list and color scale', () => {
  assert.deepEqual(versionForPackageId('dinosaurs-boy-3-5-warm-natural'), {
    rowId: 'theme-products:boy:3-5:dinosaurs', gender: 'boy', ageId: '3-5', themeId: 'dinosaurs', scaleId: 'warm-natural',
  })
  assert.equal(versionForPackageId('animals-boy-calming-blues').rowId, 'theme-products:boy:0-2:safari')
  assert.equal(versionForPackageId('something-else'), null)
})

test('a shared link is replaced everywhere in the theme list', () => {
  const shared = structuredClone(products)
  shared.layers['scale:blues'].replaced.rug.link = 'https://shop/frames'
  const [next, count] = swapThemeLink(shared, 'https://shop/frames', 'https://shop/new')
  assert.equal(count, 2)
  assert.equal(next.master.magic[0].link, 'https://shop/new')
  assert.equal(next.layers['scale:blues'].replaced.rug.link, 'https://shop/new')
  assert.ok(themeLinks(next).some((l) => l.url === 'https://shop/blue-panel'))
})

test('a theme can remove or replace age-wide products for itself', async () => {
  const { adjustAgeShared } = await import('../src/lib/themeProducts.js')
  const shared = [{ category: 'ריהוט משלים לבחירה', items: [{ name: 'מיטה', link: 'https://shop/bed' }, { name: 'ארון', link: 'https://shop/closet' }] }]
  const adjusted = adjustAgeShared(shared, {
    ageShared: { removed: ['link:https://shop/closet'], replaced: { 'link:https://shop/bed': { id: 'x', name: 'מיטת בית', link: 'https://shop/house-bed' } } },
  })
  assert.deepEqual(adjusted[0].items.map((i) => i.name), ['מיטת בית'])
  assert.equal(adjusted[0].items[0].link, 'https://shop/house-bed')
  assert.equal(shared[0].items.length, 2, 'the shared list itself is not changed')
})
