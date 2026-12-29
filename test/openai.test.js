import test from 'node:test'
import assert from 'node:assert/strict'
import { toOpenAIRequest } from '../src/lib/openai.js'

test('openai: a Gemini request becomes a Chat Completions request', () => {
  const body = {
    contents: [{ role: 'user', parts: [{ text: 'hi' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  }
  const r = toOpenAIRequest(body, 'gpt-4.1')
  assert.equal(r.response_format.type, 'json_object')
  assert.equal(r.temperature, 0.2)
  assert.match(r.messages[0].content, /JSON/)
  assert.deepEqual(r.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } })
  const r5 = toOpenAIRequest(body, 'gpt-6.1-terra')
  assert.equal(r5.temperature, undefined)
  assert.equal(r5.reasoning_effort, 'low')
})

test('openai: text calls go to OpenAI, skip a missing model, and come back in Gemini shape', async () => {
  process.env.OPENAI_API_KEY = 'sk-test'
  delete process.env.GEMINI_API_KEY
  const realFetch = globalThis.fetch
  const models = []
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).startsWith('https://api.openai.com/'))
    const { model } = JSON.parse(init.body)
    models.push(model)
    if (model === 'gpt-4.1-mini') return new Response(JSON.stringify({ error: { code: 'model_not_found', message: 'The model `gpt-4.1-mini` has been deprecated' } }), { status: 404 })
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"answer":"שלום"}' } }] }))
  }
  try {
    const { generateWithFallback } = await import(`../src/lib/geminiModels.js?openai=${Date.now()}`)
    const { json, model } = await generateWithFallback('text', { contents: [{ role: 'user', parts: [{ text: 'q' }] }] })
    assert.equal(model, 'gpt-6.1-terra')
    assert.deepEqual(models, ['gpt-4.1-mini', 'gpt-6.1-terra'])
    assert.equal(json.candidates[0].content.parts[0].text, '{"answer":"שלום"}')
  } finally {
    globalThis.fetch = realFetch
    delete process.env.OPENAI_API_KEY
  }
})
