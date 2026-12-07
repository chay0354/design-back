import test from 'node:test'
import assert from 'node:assert/strict'
import { applyEdits, phrasesOf, searchSource } from '../src/lib/codeAgent.js'

const files = new Map([
  ['src/components/admin/AiDesignTab.tsx', '<h3>\n  <Sparkles className="h-5 w-5" />\n  סוכן העריכה של האתר\n</h3>\n<Sparkles />'],
  ['src/pages/HomePage.tsx', 'export const Home = () => <h1>חדר שגדל איתם</h1>'],
])

test('code agent: exact single-match edits apply; ambiguous or foreign ones are refused', () => {
  const ok = applyEdits(files, [{ path: 'src/components/admin/AiDesignTab.tsx', find: '  <Sparkles className="h-5 w-5" />\n', replace: '' }])
  assert.deepEqual(ok.problems, [])
  assert.ok(!ok.changed.get('src/components/admin/AiDesignTab.tsx').includes('h-5 w-5'))
  const twice = applyEdits(files, [{ path: 'src/components/admin/AiDesignTab.tsx', find: 'Sparkles', replace: 'Star' }])
  assert.match(twice.problems[0], /2 times/)
  const outside = applyEdits(files, [{ path: 'package.json', find: 'a', replace: 'b' }])
  assert.match(outside.problems[0], /not a source file/)
  const created = applyEdits(files, [{ path: 'src/components/New.tsx', create: true, replace: 'x' }])
  assert.equal(created.changed.get('src/components/New.tsx'), 'x')
  // Replacement text with "$" is inserted literally.
  const dollar = applyEdits(files, [{ path: 'src/pages/HomePage.tsx', find: 'חדר שגדל איתם', replace: '$& ₪' }])
  assert.match(dollar.changed.get('src/pages/HomePage.tsx'), /\$& ₪/)
})

test('code agent: finds the files that hold the words she sees', () => {
  const hits = searchSource(files, phrasesOf('תורידי את הכוכב מהכותרת "סוכן העריכה של האתר"'))
  assert.equal(hits[0].path, 'src/components/admin/AiDesignTab.tsx')
})

test('site agent: a change that needs code is handed to the code agent', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"needsCode":true,"texts":{"x":"y"},"summary":"צריך לשנות את הקוד"}' } }] }))
  try {
    const { suggestStyleChange } = await import('../src/lib/aiStyle.js')
    const r = await suggestStyleChange({ request: 'תורידי את הכוכב', pages: [{ path: '/admin', label: 'ניהול', outline: '', texts: [], images: [], visible: ['סוכן העריכה של האתר'] }] })
    assert.equal(r.needsCode, true)
    assert.deepEqual(r.texts, {})
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})
