import test from 'node:test'
import assert from 'node:assert/strict'
import { activeRooms, agesToday, applyArchive, applyProfileReturn, applyRestore, applyComposition, applyProfileRemoval, applyRoomRemoval, kidsOf, settleAfterPurchase } from '../src/lib/family.js'

const NOW = '2026-12-22T10:00:00.000Z'
const ard = { name: 'ארד', age: 7, gender: 'boy', birthDate: '2019-05-01' }
const iyar = { name: 'אייר', age: 3, gender: 'girl', birthDate: '2023-04-01' }
const noa = { name: 'נועה', age: 4, gender: 'girl', birthDate: '2022-10-18' }
const state = () => ({
  children: [
    { roomId: 'r1', orderItemId: 'o1', name: 'ארד', age: 7, roomChildren: [{ ...ard }], packageId: 'p1', purchaseDate: NOW },
    { roomId: 'r2', orderItemId: 'o2', name: 'אייר', age: 3, roomChildren: [{ ...iyar }], packageId: 'p2', purchaseDate: NOW },
  ],
  family: [],
})

test('joining a child to another room empties her room, which moves to the archive (no empty active room)', () => {
  const out = applyComposition(state(), 'r1', [ard, iyar], NOW)
  const rooms = activeRooms(out.children)
  assert.equal(rooms.length, 1)
  assert.deepEqual(kidsOf(rooms[0]).map((k) => k.name), ['ארד', 'אייר'])
  assert.equal(rooms[0].name, 'ארד ואייר')
  assert.deepEqual(out.archived, ['o2'])
  assert.ok(out.children.find((c) => c.roomId === 'r2').archivedAt, 'history kept as archive, not deleted')
})

test('removing an assignment from a shared room leaves the child with no active room', () => {
  const s = applyComposition(state(), 'r1', [ard, iyar], NOW)
  const out = applyComposition(s, 'r1', [ard], NOW)
  assert.deepEqual(kidsOf(activeRooms(out.children)[0]).map((k) => k.name), ['ארד'])
  assert.equal(out.family.length, 1)
  assert.equal(out.family[0].name, 'אייר')
})

test('a new child added to a room is taken off the no-room list; a child is never in two rooms', () => {
  const s = state()
  s.family = [{ ...noa, unassignedAt: NOW }]
  const out = applyComposition(s, 'r2', [iyar, noa], NOW)
  assert.equal(out.family.length, 0)
  assert.throws(() => applyComposition(state(), 'r1', [ard, ard], NOW), /פעמיים/)
  assert.throws(() => applyComposition(state(), 'r1', [], NOW), /לפחות ילד אחד/)
})

test('removing a room: kids join another room, or stay without a room; the design is archived', () => {
  const joined = applyRoomRemoval(state(), 'r2', 'r1', NOW)
  assert.deepEqual(kidsOf(activeRooms(joined.children)[0]).map((k) => k.name), ['ארד', 'אייר'])
  assert.deepEqual(joined.archived, ['o2'])
  const alone = applyRoomRemoval(state(), 'r2', null, NOW)
  assert.equal(activeRooms(alone.children).length, 1)
  assert.equal(alone.family[0].name, 'אייר')
  assert.throws(() => applyRoomRemoval(state(), 'r2', 'r2', NOW), /אינו פעיל/)
})

test('removing a profile only marks it, and only when it has no active room', () => {
  const s = applyRoomRemoval(state(), 'r2', null, NOW)
  const out = applyProfileRemoval(s, iyar, NOW)
  assert.equal(out.family[0].removedAt, NOW)
  assert.throws(() => applyProfileRemoval(state(), ard, NOW), /משויך לחדר פעיל/)
})

test('after buying a new room for a child of a shared room, the source room stays active with the others', () => {
  const s = applyComposition(state(), 'r1', [ard, iyar], NOW)
  const fresh = { roomId: 'r3', orderItemId: 'o3', name: 'אייר', roomChildren: [{ ...iyar }], packageId: 'p3', purchaseDate: NOW }
  s.children.push(fresh)
  const out = settleAfterPurchase(s, [fresh], NOW)
  const rooms = activeRooms(out.children)
  assert.equal(rooms.length, 2)
  assert.deepEqual(kidsOf(rooms.find((r) => r.roomId === 'r1')).map((k) => k.name), ['ארד'])
  assert.deepEqual(out.archived, [])
})

test('a child without a birth date keeps the day the age was given when changing or leaving a room', () => {
  const old = '2025-11-01T10:00:00.000Z'
  const s = () => ({
    children: [
      { roomId: 'r1', name: 'ארד', roomChildren: [{ name: 'ארד', age: 4, gender: 'boy' }], purchaseDate: NOW },
      { roomId: 'r2', name: 'מיקה', roomChildren: [{ name: 'מיקה', age: 1, gender: 'girl' }], purchaseDate: old },
    ],
    family: [],
  })
  const alone = applyRoomRemoval(s(), 'r2', null, NOW)
  assert.equal(alone.family[0].ageAt, old)
  const joined = applyComposition(s(), 'r1', [{ name: 'ארד', age: 4, gender: 'boy' }, { name: 'מיקה', age: 1, gender: 'girl' }], NOW)
  assert.equal(kidsOf(activeRooms(joined.children)[0])[1].ageAt, old)
  const back = applyComposition({ children: alone.children, family: alone.family }, 'r1', [{ name: 'ארד', age: 4 }, { name: 'מיקה', age: 1 }], NOW)
  assert.equal(kidsOf(activeRooms(back.children)[0])[1].ageAt, old)
})

const two = () => ({
  children: [
    { roomId: 'r1', orderItemId: 'a1', name: 'ארד', roomChildren: [{ name: 'ארד', age: 4, gender: 'boy' }], purchaseDate: '2025-01-01T00:00:00.000Z', archivedAt: '2025-06-01T00:00:00.000Z' },
    { roomId: 'r1', orderItemId: 'a2', name: 'ארד', roomChildren: [{ name: 'ארד', age: 5, gender: 'boy' }], purchaseDate: '2026-01-02T00:00:00.000Z' },
    { roomId: 'r2', orderItemId: 'b1', name: 'אייר ומיקה', roomChildren: [{ name: 'אייר', age: 3, gender: 'girl' }, { name: 'מיקה', age: 1, gender: 'girl' }], purchaseDate: '2026-01-02T00:00:00.000Z' },
  ],
  family: [],
})
const byItem = (s, id) => s.children.find((c) => c.orderItemId === id)

test('archiving touches exactly the chosen room; its child stays in the family', () => {
  const out = applyArchive(two(), 'r1', 'a2', NOW)
  assert.deepEqual(out.archived, ['a2'])
  assert.equal(byItem(out, 'a2').archivedAt, NOW)
  assert.equal(byItem(out, 'a1').archivedAt, '2025-06-01T00:00:00.000Z')
  assert.ok(!byItem(out, 'b1').archivedAt)
  assert.deepEqual(out.family.map((f) => f.name), ['ארד'])
  assert.throws(() => applyArchive(two(), 'r2', 'a2', NOW), /לא נמצאה/)
})

test('choosing a design from the archive makes it the active one, with the children who live there today', () => {
  const grown = applyComposition(two(), 'r1', [{ name: 'ארד', age: 5, gender: 'boy' }, { name: 'מיקה', age: 1, gender: 'girl' }], NOW)
  const out = applyRestore(grown, 'r1', 'a1', NOW)
  const rooms = activeRooms(out.children)
  assert.equal(rooms.length, 2)
  assert.equal(rooms.find((r) => r.roomId === 'r1').orderItemId, 'a1')
  assert.deepEqual(kidsOf(byItem(out, 'a1')).map((k) => k.name), ['ארד', 'מיקה'])
  assert.deepEqual(byItem(out, 'a1').purchasedFor.map((k) => [k.name, k.age]), [['ארד', 4]], 'the age at the purchase is kept')
  assert.equal(kidsOf(byItem(out, 'a1'))[0].ageAt, '2026-01-02T00:00:00.000Z')
  assert.deepEqual(out.archived, ['a2'])
  assert.equal(out.restored, 'a1')
})

test('a room whose designs are all archived can get one back; never a child in two rooms', () => {
  const back = applyRestore(applyArchive(two(), 'r1', 'a2', NOW), 'r1', 'a1', NOW)
  assert.ok(!byItem(back, 'a1').archivedAt)
  assert.ok(byItem(back, 'a2').archivedAt)
  assert.equal(back.family.length, 0)
  const merged = applyRoomRemoval(two(), 'r1', 'r2', NOW)
  assert.throws(() => applyRestore(merged, 'r1', 'a2', NOW), /משויכים כרגע לחדר אחר/)
  const split = applyComposition(merged, 'r2', kidsOf(byItem(merged, 'b1')).filter((k) => k.name !== 'ארד'), NOW)
  const again = applyRestore(split, 'r1', 'a2', NOW)
  assert.deepEqual(activeRooms(again.children).map((r) => kidsOf(r).map((k) => k.name).join()).sort(), ['אייר,מיקה', 'ארד'])
  assert.equal(again.family.length, 0)
})

test('a removed profile can come back; the purchases were never touched', () => {
  const s = applyArchive(two(), 'r1', 'a2', NOW)
  const removed = applyProfileRemoval(s, { name: 'ארד' }, NOW)
  assert.deepEqual(agesToday(removed, new Date(NOW)).length, 2)
  assert.equal(removed.children.length, 3)
  const back = applyProfileReturn(removed, { name: 'ארד' }, NOW)
  assert.equal(back.family[0].removedAt, undefined)
  assert.equal(back.family[0].ageAt, '2026-01-02T00:00:00.000Z')
})

test("today's ages follow the birth date, or the years since the age was given", () => {
  assert.deepEqual(agesToday({ children: [{ roomId: 'x', name: 'א', roomChildren: [{ name: 'א', age: 4 }, { name: 'ב', age: 1, birthDate: '2020-12-01' }], purchaseDate: '2024-12-01T00:00:00Z' }] }, new Date(NOW)), [6, 6])
})

test('a birth date the family gave stays with the child after buying a new design', () => {
  const s = two()
  byItem(s, 'a2').roomChildren[0].birthDate = '2021-05-01'
  const record = { roomId: 'r1', orderItemId: 'a3', name: 'ארד', roomChildren: [{ name: 'ארד', age: 5, gender: 'boy' }], purchaseDate: NOW }
  s.children.push(record)
  settleAfterPurchase(s, [record], NOW)
  assert.equal(record.roomChildren[0].birthDate, '2021-05-01')
})
