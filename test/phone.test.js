import test from 'node:test'
import assert from 'node:assert/strict'
import { israeliMobile } from '../src/routes/checkout.js'

test('israeli mobile numbers are normalized; landlines and junk are refused', () => {
  assert.equal(israeliMobile('050-123-4567'), '0501234567')
  assert.equal(israeliMobile('+972 52 123 4567'), '0521234567')
  assert.equal(israeliMobile('972541234567'), '0541234567')
  assert.equal(israeliMobile(''), '')
  assert.equal(israeliMobile('031234567'), null)
  assert.equal(israeliMobile('05012345'), null)
  assert.equal(israeliMobile('050123456789'), null)
  assert.equal(israeliMobile('abc'), null)
})
