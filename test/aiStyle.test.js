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
