import test from 'node:test'
import assert from 'node:assert/strict'
import { ACTION_TYPES, askPackagesAgent, cleanAction } from '../src/lib/packagesAgent.js'

test('packages agent keeps only known actions and gives each a label', () => {
  assert.equal(cleanAction({ type: 'drop_database' }), null)
  assert.equal(cleanAction(null), null)
  const action = cleanAction({ type: 'update_product', theme: 'girl:3-5:unicorn-rainbow', productId: 'm1', changes: { link: 'https://x' } })
  assert.equal(action.label, 'update_product')
  assert.deepEqual(action.changes, { link: 'https://x' })
  assert.ok(ACTION_TYPES.includes('copy_products'))
})

test('packages agent asks for a message', async () => {
  const saved = process.env.GEMINI_API_KEY
  process.env.GEMINI_API_KEY = 'test'
  await assert.rejects(() => askPackagesAgent({ message: '   ' }), /כתבו שאלה/)
  if (saved === undefined) delete process.env.GEMINI_API_KEY
  else process.env.GEMINI_API_KEY = saved
})
