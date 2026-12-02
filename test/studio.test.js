import test from 'node:test'
import assert from 'node:assert/strict'
import { parseCsv } from '../src/lib/studio.js'

test('Raindrop CSV export is parsed, including quoted commas and new lines', () => {
  const csv = 'id,title,note,excerpt,url,folder,tags,created,cover\n1,"Lamp, cloud","nice\nsoft",,https://he.aliexpress.com/item/1.html,ספארי,"lamp,kids",2026,https://img/1.jpg\n'
  const rows = parseCsv(csv)
  assert.equal(rows.length, 2)
  assert.equal(rows[1][1], 'Lamp, cloud')
  assert.equal(rows[1][2], 'nice\nsoft')
  assert.equal(rows[1][4], 'https://he.aliexpress.com/item/1.html')
  assert.equal(rows[1][6], 'lamp,kids')
})
