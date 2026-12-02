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
