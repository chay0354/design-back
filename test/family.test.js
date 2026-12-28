import test from 'node:test'
import assert from 'node:assert/strict'
import { activeRooms, applyComposition, applyProfileRemoval, applyRoomRemoval, kidsOf, settleAfterPurchase } from '../src/lib/family.js'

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
