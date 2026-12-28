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

test('studio names: Hebrew with English, a used or repeated name in either language is dropped, at most five', async () => {
  const saved = { fetch: globalThis.fetch, gemini: process.env.GEMINI_API_KEY, openai: process.env.OPENAI_API_KEY }
  process.env.GEMINI_API_KEY = 'test-key'
  delete process.env.OPENAI_API_KEY
  let sent = ''
  const names = [
    { he: 'משחקים בגדול', en: 'game on', description: 'א' },
    { he: 'גיימרים', en: 'Level Up', description: 'ב' },
    { he: 'רק בעברית', en: '', description: 'ג' },
    { he: 'עוד סיבוב', en: 'One More Round', description: 'ד' },
    { he: 'עוד סיבוב אחד', en: 'One More Round', description: 'ה' },
    ...[1, 2, 3, 4, 5].map((n) => ({ he: 'שם ' + n, en: 'Name ' + 'ABCDE'[n - 1], description: '' })),
  ]
  globalThis.fetch = async (_url, options) => {
    sent = String(options.body)
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ names }) }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const result = await suggestNames({ concept: 'חדר גיימינג', taken: ['Game On', 'גיימרים'] })
    assert.deepEqual(result.names.map((n) => n.en), ['One More Round', 'Name A', 'Name B', 'Name C', 'Name D'])
    assert.match(sent, /Game On/)
  } finally {
    globalThis.fetch = saved.fetch
    for (const [key, value] of [['GEMINI_API_KEY', saved.gemini], ['OPENAI_API_KEY', saved.openai]]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
