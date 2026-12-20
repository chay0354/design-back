import test from 'node:test'
import assert from 'node:assert/strict'
import { suggestNames } from '../src/lib/studioScout.js'

test('studio names: asks for a concept or board items before calling the AI', async () => {
  const before = process.env.OPENAI_API_KEY
  process.env.OPENAI_API_KEY = 'test-key'
  try {
    await assert.rejects(() => suggestNames({ concept: '  ', items: [] }), (e) => e.status === 400)
  } finally {
    if (before === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = before
  }
})
