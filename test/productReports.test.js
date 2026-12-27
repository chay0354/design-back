import test from 'node:test'
import assert from 'node:assert/strict'
import { createProductReport } from '../src/lib/productReports.js'

test('product report needs the product details', async () => {
  const r = await createProductReport({ id: 'u1', email: 'a@b.c' }, { packageId: 'p' })
  assert.equal(r.error, 'missing')
})

test('guide access: age group of a package id', async () => {
  const { ageGroupOfPackage } = await import('../src/lib/guideAccess.js')
  assert.equal(ageGroupOfPackage('dinosaurs-boy-3-5-warm-natural'), '3-5')
  assert.equal(ageGroupOfPackage('flowers-dream-garden-girl-0-2-warm-natural'), '0-2')
  assert.equal(ageGroupOfPackage('animals-boy-warm-natural'), '')
})

test('guide assets: unknown names are refused before any lookup', async () => {
  const { guideAsset } = await import('../src/lib/guideAccess.js')
  assert.equal(await guideAsset({ id: 'u' }, 'main-wall', '../../.env'), null)
  assert.equal(await guideAsset({ id: 'u' }, 'other', 'W01.webp'), null)
})
