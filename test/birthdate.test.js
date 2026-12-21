import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ageFromBirthDate, cleanAllocationChild } from '../src/routes/rooms.js'

test('age from birth date counts whole years', () => {
  const today = new Date(Date.UTC(2026, 11, 21))
  assert.equal(ageFromBirthDate('2022-10-18', today), 4)
  assert.equal(ageFromBirthDate('2022-12-21', today), 4)
  assert.equal(ageFromBirthDate('2022-12-22', today), 3)
  assert.equal(ageFromBirthDate('2027-01-01', today), null)
  assert.equal(ageFromBirthDate('2022-02-30', today), null)
  assert.equal(ageFromBirthDate('18.10.2022', today), null)
})

test('allocation child: birth date wins and is kept; bad dates are refused', () => {
  const child = cleanAllocationChild({ name: 'נועה', birthDate: '2020-01-01', age: 1, gender: 'girl' }, 0)
  assert.equal(child.birthDate, '2020-01-01')
  assert.ok(child.age >= 6)
  assert.throws(() => cleanAllocationChild({ name: 'נועה', birthDate: '2999-01-01' }, 0))
  assert.deepEqual(cleanAllocationChild({ name: 'ארד', age: 7, gender: 'boy' }, 0), { name: 'ארד', age: 7, gender: 'boy' })
})
