import test from 'node:test'
import assert from 'node:assert/strict'

test('gemini: a model that is not found is skipped and the next one is used', async () => {
  process.env.GEMINI_API_KEY = 'test-key'
  delete process.env.GEMINI_IMAGE_MODEL
  const calls = []
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const u = String(url)
    calls.push(u)
    if (u.includes('/models?')) {
      return new Response(JSON.stringify({ models: [
        { name: 'models/gemini-3-pro-image-preview', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
      ] }))
    }
    if (u.includes('gemini-3-pro-image-preview')) return new Response(JSON.stringify({ error: { message: 'models/gemini-3-pro-image-preview is not found' } }), { status: 404 })
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] }))
  }
  try {
    const { generateWithFallback, modelCandidates } = await import('../src/lib/geminiModels.js')
    assert.deepEqual((await modelCandidates('image')).slice(0, 2), ['gemini-3-pro-image-preview', 'gemini-2.5-flash-image'])
    const { model } = await generateWithFallback('image', { contents: [] })
    assert.equal(model, 'gemini-2.5-flash-image')
    // Remembered: the next call goes straight to the working model.
    calls.length = 0
    await generateWithFallback('image', { contents: [] })
    assert.ok(calls[0].includes('gemini-2.5-flash-image:generateContent'))
  } finally {
    globalThis.fetch = realFetch
    delete process.env.GEMINI_API_KEY
  }
})

test('gemini: retired text models ("no longer available") fall through to a newer model the key has', async () => {
  process.env.GEMINI_API_KEY = 'test-key-2'
  delete process.env.GEMINI_TEXT_MODEL
  const realFetch = globalThis.fetch
  const tried = []
  globalThis.fetch = async (url) => {
    const u = String(url)
    if (u.includes('/models?')) {
      return new Response(JSON.stringify({ models: [
        'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-9.1-flash', 'gemini-9.1-pro', 'gemini-9.1-flash-image', 'gemini-9.1-flash-tts', 'text-embedding-004',
      ].map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }))
    }
    const model = u.match(/models\/([^:]+):/)?.[1]
    tried.push(model)
    if (model.startsWith('gemini-2.5')) {
      return new Response(JSON.stringify({ error: { message: `This model models/${model} is no longer available to new users.` } }), { status: 404 })
    }
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }))
  }
  try {
    const mod = await import(`../src/lib/geminiModels.js?retired=${Date.now()}`)
    const { model } = await mod.generateWithFallback('text', { contents: [] })
    assert.equal(model, 'gemini-9.1-flash')
    assert.deepEqual(tried, ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-9.1-flash'])
    assert.equal((await mod.modelCandidates('reasoning')).at(-2), 'gemini-9.1-pro')
  } finally {
    globalThis.fetch = realFetch
    delete process.env.GEMINI_API_KEY
  }
})
