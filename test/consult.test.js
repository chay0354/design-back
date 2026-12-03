import test from 'node:test'
import assert from 'node:assert/strict'
import { CONSULT_DEFAULTS, computeSlots, israelTime } from '../src/lib/consult.js'

test('consult slots: weekly hours in Israel time, 30-minute slots, busy time and notice left out', () => {
  const settings = { ...CONSULT_DEFAULTS, weekly: { 0: [{ from: '10:00', to: '12:00' }], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, minNoticeHours: 0, horizonDays: 8, maxPerDay: 10, blocked: [] }
  const now = new Date('2026-12-05T08:00:00Z') // Saturday
  const sunday = '2026-12-06'
  const busy = [{ start: israelTime(sunday, '10:30').toISOString(), end: israelTime(sunday, '11:00').toISOString() }]
  const slots = computeSlots(settings, { now, busy }).filter((s) => s.day === sunday)
  assert.deepEqual(slots.map((s) => s.time), ['10:00', '11:00', '11:30'])
  // Winter time in Israel is UTC+2.
  assert.equal(slots[0].start, '2026-12-06T08:00:00.000Z')
})

test('consult slots: blocked dates, daily limit and summer time', () => {
  const settings = { ...CONSULT_DEFAULTS, weekly: { 0: [{ from: '10:00', to: '12:00' }], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] }, minNoticeHours: 0, horizonDays: 8, maxPerDay: 2, blocked: [{ date: '2027-06-13', note: 'חופשה' }] }
  const now = new Date('2027-06-12T08:00:00Z')
  assert.equal(computeSlots(settings, { now }).filter((s) => s.day === '2027-06-13').length, 0)
  const next = computeSlots(settings, { now }).filter((s) => s.day === '2027-06-20')
  assert.deepEqual(next.map((s) => s.time), ['10:00', '10:30'])
  assert.equal(next[0].start, '2027-06-20T07:00:00.000Z') // summer time: UTC+3
})

test('google connect: the link asks for calendar access and comes back to our callback; only our signed state is accepted', async () => {
  process.env.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com'
  process.env.GOOGLE_CLIENT_SECRET = 'secret'
  const { connectUrl, checkState, makeState } = await import('../src/lib/googleCalendar.js')
  const url = new URL(connectUrl())
  assert.equal(url.searchParams.get('redirect_uri'), 'https://design-back.vercel.app/api/admin/google/callback')
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.match(url.searchParams.get('scope'), /calendar\.events/)
  assert.match(url.searchParams.get('scope'), /calendar\.freebusy/)
  assert.equal(checkState(makeState()), true)
  assert.equal(checkState('123.forged'), false)
  delete process.env.GOOGLE_CLIENT_ID
  delete process.env.GOOGLE_CLIENT_SECRET
})
