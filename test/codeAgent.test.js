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

test('code agent: searches, reads, edits and commits the real file, like a developer', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  process.env.GITHUB_TOKEN = 'gh-test'
  const page = 'export const Gift = () => (\n  <img\n    src="/assets/gift/gift-card.jpg"\n    className="mx-auto block w-full [mask-image:radial-gradient(ellipse_at_center,black_62%,transparent_76%)]"\n  />\n)'
  const replies = [
    [{ name: 'search', args: { pattern: 'gift-card' } }],
    [{ name: 'read_file', args: { path: 'src/pages/GiftVoucherPage.tsx' } }],
    [{ name: 'edit_file', args: { path: 'src/pages/GiftVoucherPage.tsx', find: ' [mask-image:radial-gradient(ellipse_at_center,black_62%,transparent_76%)]', replace: '' } }],
    [{ name: 'finish', args: { summary: 'הורדתי את הפייד מהקצוות של כרטיס המתנה.', commitMessage: 'Remove gift card edge fade' } }],
  ]
  const seen = []
  let committedTree = null
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    if (u.startsWith('https://api.openai.com/')) {
      const body = JSON.parse(init.body)
      seen.push(body.messages.at(-1))
      const calls = replies.shift().map((c, i) => ({ id: `c${seen.length}${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }))
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: calls } }] }))
    }
    if (u.includes('/git/ref/heads/main')) return new Response(JSON.stringify({ object: { sha: 'h'.repeat(40) } }))
    if (u.includes('/git/trees/') && init.method === 'GET') return new Response(JSON.stringify({ tree: [{ type: 'blob', path: 'src/pages/GiftVoucherPage.tsx', size: 300 }, { type: 'blob', path: 'package.json', size: 10 }] }))
    if (u.endsWith('/graphql')) return new Response(JSON.stringify({ data: { repository: { f0: { text: page } } } }))
    if (u.includes('/git/commits/') && init.method === 'GET') return new Response(JSON.stringify({ tree: { sha: 't'.repeat(40) } }))
    if (u.endsWith('/git/trees')) {
      committedTree = JSON.parse(init.body)
      return new Response(JSON.stringify({ sha: 'n'.repeat(40) }))
    }
    if (u.endsWith('/git/commits')) return new Response(JSON.stringify({ sha: 'c'.repeat(40) }))
    if (u.includes('/git/refs/heads/main')) return new Response(JSON.stringify({}))
    throw new Error(`unexpected ${u}`)
  }
  try {
    const { codeAgentStep } = await import(`../src/lib/codeAgent.js?loop=${Date.now()}`)
    const r = await codeAgentStep({ request: 'תורידי לגמרי את ההעלמות בקצוות של כרטיס המתנה', route: '/admin' })
    assert.equal(r.done, true)
    assert.equal(r.committed, true)
    assert.equal(r.sha, 'c'.repeat(40))
    assert.match(seen[1].content, /GiftVoucherPage\.tsx:3/)
    assert.match(seen[2].content, /mask-image/)
    assert.equal(committedTree.tree[0].path, 'src/pages/GiftVoucherPage.tsx')
    assert.ok(!committedTree.tree[0].content.includes('mask-image'))
    assert.deepEqual(r.activity.slice(0, 2), ['מחפש בקוד: gift-card', 'קורא את GiftVoucherPage.tsx'])
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
    delete process.env.GITHUB_TOKEN
  }
})
