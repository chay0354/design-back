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
  let createdRef = null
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
    if (u.endsWith('/git/refs') && init.method === 'POST') {
      createdRef = JSON.parse(init.body)
      return new Response(JSON.stringify({}))
    }
    if (u.includes('/git/refs/heads/main')) throw new Error('the live branch must not move before the test build passed')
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
    assert.deepEqual(createdRef, { ref: `refs/heads/site-agent/${'c'.repeat(12)}`, sha: 'c'.repeat(40) })
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
    delete process.env.GITHUB_TOKEN
  }
})

test('uploads: a video she attached reaches the site agent and the code agent with its link and how to show it', async () => {
  const { describeUploads } = await import('../src/lib/codeAgent.js')
  const video = 'https://x.supabase.co/storage/v1/object/public/package-images/site-media/a.mp4'
  const text = describeUploads([{ name: 'חדר.mp4', url: video, kind: 'video' }], [{ name: 'old.pdf', url: 'https://x.supabase.co/b.pdf', kind: 'file' }, { name: 'bad', url: 'javascript:alert(1)' }])
  assert.match(text, /video 1 "חדר\.mp4": https:\/\/x\.supabase\.co\/.*a\.mp4/)
  assert.match(text, /earlier[\s\S]*file 1 "old\.pdf"/)
  assert.match(text, /<video src="url" controls playsInline/)
  assert.ok(!text.includes('javascript:'))
  assert.equal(describeUploads([], []), '')

  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  let prompt = ''
  globalThis.fetch = async (_url, init) => {
    prompt = JSON.stringify(JSON.parse(init.body).messages)
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"needsCode":true,"summary":""}' } }] }))
  }
  try {
    const { suggestStyleChange } = await import('../src/lib/aiStyle.js')
    const r = await suggestStyleChange({ request: '', attachments: [{ name: 'חדר.mp4', url: video, kind: 'video' }], pages: [{ path: '/', label: 'בית', texts: [], images: [], visible: ['שלום'] }] })
    assert.equal(r.needsCode, true)
    assert.match(prompt, /UPLOADED VIDEOS AND FILES/)
    assert.match(prompt, /a\.mp4/)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})

test('code agent: leftovers that would break the build are caught before saving', async () => {
  const { unusedNames } = await import('../src/lib/codeAgent.js')
  const page = "import { useState, type FC } from 'react'\nimport Foo from './y'\nfunction scrollToSection(id: string) { return id }\nconst ROLES = ['a']\nexport default function P() { const [a] = useState(0); const f: FC | null = null; return [...ROLES, a, f] }"
  assert.deepEqual(unusedNames('src/pages/LandingPage.tsx', page), ['src/pages/LandingPage.tsx: Foo', 'src/pages/LandingPage.tsx: scrollToSection'])
  assert.deepEqual(unusedNames('src/index.css', 'a{}'), [])
})

test('code agent: a pasted text that breaks the code syntax is caught before saving', async () => {
  const { syntaxProblems } = await import('../src/lib/codeAgent.js')
  const broken = "export const STORE: Record<string, string> = {\n  'part-15': `a ` text with ` backticks`,\n}"
  assert.ok(syntaxProblems('src/data/store.ts', broken).length > 0)
  assert.deepEqual(syntaxProblems('src/pages/Ok.tsx', 'export const A = () => <div className="x">שלום</div>'), [])
})

test('code agent: a change goes live only after its test build passed; a moved live code gets the same files on top', async () => {
  process.env.GITHUB_TOKEN = 'gh-test'
  const sha = 'a'.repeat(40)
  const calls = []
  let status = 'pending'
  let head = 'p'.repeat(40)
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    calls.push(`${init.method} ${u.replace('https://api.github.com/repos/chay0354/design-front', '')}`)
    if (u.endsWith(`/commits/${sha}/status`)) return new Response(JSON.stringify({ statuses: [{ context: 'Vercel', state: status }] }))
    if (u.endsWith(`/commits/${sha}`)) return new Response(JSON.stringify({ parents: [{ sha: 'p'.repeat(40) }], files: [{ filename: 'src/pages/A.tsx', status: 'modified' }], commit: { message: 'Site agent: x' } }))
    if (u.includes('/git/ref/heads/main')) return new Response(JSON.stringify({ object: { sha: head } }))
    if (u.includes('/contents/src/pages/A.tsx?ref=' + sha)) return new Response(JSON.stringify({ sha: 'new', content: Buffer.from('after').toString('base64') }))
    if (u.includes('/contents/src/pages/A.tsx')) return new Response(JSON.stringify({ sha: 'same' }))
    if (u.includes('/git/commits/') && init.method === 'GET') return new Response(JSON.stringify({ tree: { sha: 't'.repeat(40) } }))
    if (u.endsWith('/git/trees')) return new Response(JSON.stringify({ sha: 'n'.repeat(40) }))
    if (u.endsWith('/git/commits')) return new Response(JSON.stringify({ sha: 'm'.repeat(40) }))
    return new Response(JSON.stringify({}))
  }
  try {
    const { publishCodeChange } = await import(`../src/lib/codeAgent.js?publish=${Date.now()}`)
    await assert.rejects(publishCodeChange(sha), /עוד לא עבר/)
    status = 'success'
    // The live code did not move: main simply moves to the tested change.
    assert.deepEqual(await publishCodeChange(sha), { sha })
    assert.ok(calls.some((c) => c === 'PATCH https://api.github.com/repos/chay0354/design-front/git/refs/heads/main' || c.endsWith('PATCH /git/refs/heads/main')))
    assert.ok(calls.some((c) => c.startsWith('DELETE') && c.includes('/git/refs/heads/site-agent/aaaaaaaaaaaa')))
    // The live code moved meanwhile (other files): the same files are applied on top of it.
    head = 'h'.repeat(40)
    assert.deepEqual(await publishCodeChange(sha), { sha: 'm'.repeat(40) })
  } finally {
    globalThis.fetch = realFetch
    delete process.env.GITHUB_TOKEN
  }
})

test('site agent: a brief part is saved as a note, not as code', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  let prompt = ''
  globalThis.fetch = async (_u, init) => {
    prompt = JSON.stringify(JSON.parse(init.body).messages)
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"note":{"title":"בריף דף הבית — חלק 4 מתוך 15"},"needsCode":true,"summary":"שמרתי את חלק 4 מתוך 15."}' } }] }))
  }
  try {
    const { suggestStyleChange } = await import('../src/lib/aiStyle.js')
    const r = await suggestStyleChange({ request: 'חלק 4 מתוך 15 — שמור', notes: [{ title: 'בריף — חלק 3 מתוך 15', text: '...' }], pages: [{ path: '/', label: 'בית', texts: [], images: [], visible: ['שלום'] }] })
    assert.deepEqual(r.note, { title: 'בריף דף הבית — חלק 4 מתוך 15' })
    assert.equal(r.needsCode, undefined)
    assert.match(prompt, /SAVED NOTES so far: \\"בריף — חלק 3 מתוך 15\\"/)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
  const { describeNotes } = await import('../src/lib/codeAgent.js')
  assert.match(describeNotes([{ title: 'בריף', text: 'מקטע 1: כותרת' }]), /SAVED NOTES[\s\S]*--- בריף ---\nמקטע 1: כותרת/)
})
