import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadMoodboard } from '../src/lib/aiDesign.js'

const bytes = Buffer.from('jpeg-bytes')
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
const load = (mimeType = 'image/jpeg') => async () => ({ mimeType, data: bytes.toString('base64') })

test('the approved moodboard is loaded as a real picture for the render', async () => {
  assert.equal((await loadMoodboard({ url: '/m.jpg', sha256 }, {}, load())).data, bytes.toString('base64'))
})
test('no moodboard, another file, another type or a failed download stops the request', async () => {
  await assert.rejects(loadMoodboard(undefined, {}, load()), { status: 400 })
  await assert.rejects(loadMoodboard({ url: '/m.jpg' }, {}, load()), { status: 400 })
  await assert.rejects(loadMoodboard({ url: '/m.jpg', sha256: 'b'.repeat(64) }, {}, load()), { status: 409 })
  await assert.rejects(loadMoodboard({ url: '/m.jpg', sha256 }, {}, load('image/png')), { status: 409 })
  await assert.rejects(loadMoodboard({ url: '/m.jpg', sha256 }, {}, async () => { throw new Error('offline') }), /offline/)
})
