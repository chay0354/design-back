import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeCss } from '../src/lib/aiStyle.js'

test('AI design CSS keeps plain styling and strips imports, scripts and external URLs', () => {
  const css = sanitizeCss(`@import url("https://evil.example/x.css");
html[data-route="/questionnaire"] [data-wall-options] img { aspect-ratio: 16/9 !important; }
.hero { background: url("https://evil.example/t.png") !important; width: expression(alert(1)); }
.local { background-image: url('/assets/faq-cta.jpg') !important; }
</style><script>alert(1)</script>`)
  assert.ok(!css.includes('@import'))
  assert.ok(!css.includes('evil.example'))
  assert.ok(!css.includes('expression('))
  assert.ok(!/<\/?(style|script)/i.test(css))
  assert.ok(css.includes('aspect-ratio: 16/9 !important'))
  assert.ok(css.includes('url("/assets/faq-cta.jpg")'))
})

test('AI design CSS with unbalanced braces is refused', () => {
  assert.throws(() => sanitizeCss('.a { color: red !important;'), /לא תקין/)
})

test('site agent: only listed texts change, images only to attached or existing urls, pictures reach the AI', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  let sent
  globalThis.fetch = async (_url, init) => {
    sent = JSON.parse(init.body)
    const answer = {
      css: 'html[data-route="/"] h1 { color: #7F5E40 !important; }',
      texts: { 'home.title': 'כותרת חדשה', 'not.on.page': 'x', 'footer.config': '{"email":"a@b.co"}' },
      images: { 'home.hero': 'https://cdn.example/up/1.jpg', 'home.second': 'https://evil.example/x.jpg', 'missing.key': 'https://cdn.example/up/1.jpg' },
      summary: 'שיניתי',
      scope: 'page',
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  }
  try {
    const { suggestStyleChange } = await import(`../src/lib/aiStyle.js?agent=${Date.now()}`)
    const out = await suggestStyleChange({
      request: 'תחליפי את התמונה הראשית לתמונה ששלחתי ותשני את הכותרת',
      path: '/',
      texts: [{ key: 'home.title', text: 'ישן' }],
      images: [{ key: 'home.hero', src: 'https://site/a.jpg' }, { key: 'home.second', src: 'https://site/b.jpg' }],
      attachments: [{ url: 'https://cdn.example/up/1.jpg', dataUrl: 'data:image/jpeg;base64,AAAA', name: 'room.jpg' }],
    })
    assert.deepEqual(out.texts, { 'home.title': 'כותרת חדשה', 'footer.config': '{"email":"a@b.co"}' })
    assert.deepEqual(out.images, { 'home.hero': 'https://cdn.example/up/1.jpg' })
    assert.match(out.css, /#7F5E40/)
    const user = sent.messages.find((m) => m.role === 'user')
    assert.ok(user.content.some((c) => c.type === 'image_url' && c.image_url.url === 'data:image/jpeg;base64,AAAA'))
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})

test('site agent, whole site: sees every page and may change a text on any of them', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  let prompt = ''
  globalThis.fetch = async (_url, init) => {
    prompt = JSON.parse(init.body).messages.find((m) => m.role === 'user').content[0].text
    const answer = { css: '', texts: { 'faq.title': 'שאלות ותשובות', 'nowhere.key': 'x' }, images: {}, summary: 'שיניתי את כותרת השאלות', scope: 'page' }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  }
  try {
    const { suggestStyleChange } = await import(`../src/lib/aiStyle.js?site=${Date.now()}`)
    const out = await suggestStyleChange({
      request: 'תשני את הכותרת בעמוד השאלות לשאלות ותשובות',
      pages: [
        { path: '/', label: 'עמוד הבית', texts: [{ key: 'home.title', text: 'בית' }], images: [], outline: 'h1 "בית"' },
        { path: '/faq', label: 'שאלות נפוצות', texts: [{ key: 'faq.title', text: 'שאלות נפוצות' }], images: [], outline: 'h1 "שאלות נפוצות"' },
      ],
    })
    assert.deepEqual(out.texts, { 'faq.title': 'שאלות ותשובות' })
    assert.match(prompt, /### PAGE \/faq/)
    assert.match(prompt, /applied at once/)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})

test('site agent, whole site: any shown text (also in the admin) can be replaced; texts that are not shown are refused', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  const realFetch = globalThis.fetch
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    const answer = {
      replacements: [
        { find: 'סוכן האתר', replace: 'סוכן העריכה של האתר', page: '/admin' },
        { find: 'טקסט שלא קיים בשום מקום', replace: 'x', page: '/' },
      ],
      texts: {},
      images: {},
      css: '',
      summary: 'שיניתי את הכותרת במסך הסוכן',
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }))
  }
  try {
    const { suggestStyleChange } = await import(`../src/lib/aiStyle.js?repl=${Date.now()}`)
    const out = await suggestStyleChange({
      request: 'תשנה את הטקסט סוכן האתר לסוכן העריכה של האתר',
      pages: [
        { path: '/', label: 'בית', texts: [], images: [], visible: ['ברוכים הבאים'] },
        { path: '/admin', label: 'לוח הניהול', texts: [], images: [], visible: ['סוכן האתר', 'כותבים מה לשנות באתר'] },
      ],
    })
    assert.deepEqual(out.replacements, [{ find: 'סוכן האתר', replace: 'סוכן העריכה של האתר', page: '/admin' }])
    // The strong model, and a prompt that tells it to act rather than ask for technical details.
    assert.equal(body.model, 'gpt-4.1')
    const prompt = body.messages.find((m) => m.role === 'user').content[0].text
    assert.match(prompt, /Never ask her for technical details/)
    assert.match(prompt, /OTHER TEXTS:\n- "סוכן האתר"/)
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})
