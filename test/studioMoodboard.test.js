import { test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { loadDesignImages, loadMoodboard } from '../src/lib/aiDesign.js'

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
test('studio render loads independent references concurrently, preserving their order and exact moodboard', async () => {
  const started = []
  const releases = []
  const fetchImage = (url) => new Promise(resolve => {
    started.push(url)
    releases.push(() => resolve({ mimeType:'image/jpeg', data: bytes.toString('base64'), url }))
  })
  const result = loadDesignImages('studio-render','/room.jpg',{moodboard:{url:'/m.jpg',sha256},extra:['/a.jpg','/b.jpg']},{},fetchImage)
  assert.deepEqual(started,['/m.jpg','/room.jpg','/a.jpg','/b.jpg'])
  releases.reverse().forEach(release=>release())
  const [mood,source,extras]=await result
  assert.equal(mood.url,'/m.jpg')
  assert.equal(source.url,'/room.jpg')
  assert.deepEqual(extras.map(x=>x.url),['/a.jpg','/b.jpg'])
})
test('a broken product image gives an actionable error before generation', async () => {
  const fetchImage = async url => {
    if(url==='/bad.jpg')throw new Error('offline')
    return { mimeType:'image/jpeg', data: bytes.toString('base64') }
  }
  await assert.rejects(loadDesignImages('studio-render','/room.jpg',{moodboard:{url:'/m.jpg',sha256},extra:['/bad.jpg'],labels:['מנורה']},{},fetchImage), /מנורה/)
})

test('concept Hero requires the approved moodboard and actual item photos but no client room image',async()=>{
  const bytes=Buffer.from('test moodboard JPEG bytes')
  const hash=crypto.createHash('sha256').update(bytes).digest('hex')
  const loaded=[]
  const read=async (url)=>{loaded.push(url);return {mimeType:'image/jpeg',data:bytes.toString('base64')}}
  const [m,source,products]=await loadDesignImages('studio-render','',{moodboard:{url:'/m.jpg',sha256:hash},extra:['/product.jpg']},{},read)
  assert.ok(m);assert.equal(source,null);assert.equal(products.length,1);assert.deepEqual(loaded.sort(),['/m.jpg','/product.jpg'])
})
