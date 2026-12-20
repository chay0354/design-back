import test from 'node:test'
import assert from 'node:assert/strict'
import { readBuilder, writeBuilder } from '../src/lib/designBuilder.js'

function store() {
  let row
  return {
    from(name) {
      assert.equal(name, 'app_settings')
      let mode, next, expected
      return {
        select() {
          return this
        },
        insert(v) {
          mode = 'insert'
          next = v
          return this
        },
        update(v) {
          mode = 'update'
          next = v
          return this
        },
        eq(k, v) {
          if (k === 'key') assert.equal(v, 'studio_builder_v1')
          else {
            assert.equal(k, 'value->>revision')
            expected = v
          }
          return this
        },
        maybeSingle() {
          if (mode === 'insert' && row) return { error: { code: '23505' } }
          if (mode === 'update' && row?.value.revision !== expected) return { data: null }
          if (mode) row = next
          return { data: row }
        },
      }
    },
  }
}
const workspace = { version: 1, boards: [{ id: 'a', name: 'room', pieces: [], options: [], assets: [] }], reviews: {} }
test('first save, revision race, recovery and stale phone', async () => {
  const db = store()
  assert.equal((await readBuilder(db)).workspace, null)
  const first = await writeBuilder(db, { revision: '', workspace })
  await assert.rejects(writeBuilder(db, { revision: '', workspace }), { status: 409 })
  const second = await writeBuilder(db, { ...first, workspace })
  await assert.rejects(writeBuilder(db, { ...first, workspace }), { status: 409 })
  assert.deepEqual(await readBuilder(db), { ...second, workspace })
})
test('reject malformed boards and oversized documents', async () => {
  for (const boards of [[], [null], [{ id: 'b' }]])
    await assert.rejects(writeBuilder(store(), { revision: '', workspace: { ...workspace, boards } }), { status: 400 })
  await assert.rejects(
    writeBuilder(store(), { revision: '', workspace: { ...workspace, notes: 'x'.repeat(1800001) } }),
    { status: 413 },
  )
})

import { studioPreferences } from '../src/lib/designBuilder.js'
test('studio preferences use only allowed destinations and valid measurements', () => {
  const defaults = { landing:'board',width:350,suppliers:'IKEA',minRating:4.5 }
  assert.deepEqual(studioPreferences({...defaults,admin:true}),defaults)
  for (const patch of [{landing:'https://example.com'},{width:-1},{minRating:6},{suppliers:null}]) {
    assert.throws(()=>studioPreferences({...defaults,...patch}),{status:400})
  }
})

test('history is preserved with CAS and never changes working document on read', async()=>{
 const db=store()
 const a=await writeBuilder(db,{revision:'',workspace})
 const next={...workspace,boards:[{...workspace.boards[0],name:'new name'}]}
 const b=await writeBuilder(db,{revision:a.revision,workspace:next})
 const {builderHistory}=await import('../src/lib/designBuilder.js')
 const history=await builderHistory(db)
 assert.equal(history.length,1)
 assert.equal(history[0].workspace.boards[0].name,'room')
 assert.deepEqual(await readBuilder(db),{revision:b.revision,workspace:next})
})
