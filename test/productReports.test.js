import test from 'node:test'
import assert from 'node:assert/strict'
import { createProductReport } from '../src/lib/productReports.js'

test('product report needs the product details', async () => {
  const r = await createProductReport({ id: 'u1', email: 'a@b.c' }, { packageId: 'p' })
  assert.equal(r.error, 'missing')
})
