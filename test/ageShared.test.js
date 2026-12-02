import test from 'node:test'
import assert from 'node:assert/strict'
import { ageGroupFor, mergeAgeShared } from '../src/lib/ageShared.js'

const shared = {
  '0-2': [
    { category: 'עיצוב הבסיס', items: [{ name: 'מנורת לילה', link: 'https://x/lamp' }, { name: 'רק לבנות', link: 'https://x/girl', genders: ['girl'] }, { name: 'מוסתר', link: 'https://x/h', hidden: true }] },
    { category: 'ריהוט משלים לבחירה', items: [{ name: 'כורסת הנקה', link: 'https://x/chair' }] },
  ],
}

test('age groups', () => {
  assert.equal(ageGroupFor([0, 2]), '0-2')
  assert.equal(ageGroupFor([3, 5]), '3-5')
  assert.equal(ageGroupFor([6, 10]), '6-10')
})

test('shared products join the matching section or a new one, by gender, without duplicates', () => {
  const pkg = {
    gender: 'boy',
    ageRange: [0, 2],
    shoppingCategories: [{ category: 'מוצרי בסיס', items: [{ name: 'שטיח', link: 'https://x/rug' }, { name: 'מנורה', link: 'https://x/lamp' }] }],
  }
  const merged = mergeAgeShared(pkg, shared)
  // "עיצוב הבסיס" joins "מוצרי בסיס"; sections stay in their fixed order.
  assert.deepEqual(merged.shoppingCategories.map((c) => c.category), ['מוצרי בסיס', 'ריהוט משלים לבחירה'])
  assert.deepEqual(merged.shoppingCategories[0].items.map((i) => i.name), ['שטיח', 'מנורה'])
  assert.deepEqual(merged.shoppingCategories[1].items.map((i) => i.name), ['כורסת הנקה'])
  assert.equal(pkg.shoppingCategories[0].items.length, 2, 'original package is not changed')
})

test('girls get girl-only products; other ages get nothing', () => {
  const girl = mergeAgeShared({ gender: 'girl', ageRange: [0, 2], shoppingCategories: [] }, shared)
  assert.deepEqual(girl.shoppingCategories[0].items.map((i) => i.name), ['מנורת לילה', 'רק לבנות'])
  const older = mergeAgeShared({ gender: 'girl', ageRange: [3, 5], shoppingCategories: [] }, shared)
  assert.deepEqual(older.shoppingCategories, [])
})
