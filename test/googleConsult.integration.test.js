import test from 'node:test'
import assert from 'node:assert/strict'

/**
 * The consult feature end to end on the server, with Google and the settings table simulated:
 * connect (code → refresh token stored), token refresh and reuse, free/busy, creating a meeting
 * with a Meet link and invitations, moving and cancelling it, slots minus busy time, disconnect.
 */
process.env.SUPABASE_URL = 'https://mock.supabase.co'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_testtesttesttesttesttest'
process.env.GOOGLE_CLIENT_ID = 'cid.apps.googleusercontent.com'
process.env.GOOGLE_CLIENT_SECRET = 'secret'

const store = new Map() // app_settings key → value
const calls = []
let tokenRefreshes = 0
let events = {}
const realFetch = globalThis.fetch

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? String(input))
  const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase()
  const bodyText = init.body ? (typeof init.body === 'string' ? init.body : init.body.toString()) : ''
  calls.push({ method, url: url.toString(), body: bodyText, headers: init.headers })
  const json = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  // Supabase app_settings
  if (url.host === 'mock.supabase.co' && url.pathname.endsWith('/app_settings')) {
    if (method === 'GET') {
      const key = (url.searchParams.get('key') || '').replace(/^eq\./, '')
      return json(200, store.has(key) ? [{ value: store.get(key) }] : [])
    }
    if (method === 'POST') {
      const rows = JSON.parse(bodyText)
      for (const row of Array.isArray(rows) ? rows : [rows]) store.set(row.key, row.value)
      return json(201, [])
    }
  }
  // Google OAuth token endpoint
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/token') {
    const params = new URLSearchParams(bodyText)
    if (params.get('grant_type') === 'authorization_code') {
      if (params.get('code') !== 'good-code') return json(400, { error: 'invalid_grant' })
      const idToken = `x.${Buffer.from(JSON.stringify({ email: 'meet@petite-dreams.com' })).toString('base64url')}.y`
      return json(200, { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 3599, id_token: idToken, scope: 'calendar.events calendar.freebusy' })
    }
    if (params.get('grant_type') === 'refresh_token') {
      tokenRefreshes += 1
      assert.equal(params.get('refresh_token'), 'rt-1')
      return json(200, { access_token: `at-r${tokenRefreshes}`, expires_in: 3599 })
    }
  }
  if (url.host === 'oauth2.googleapis.com' && url.pathname === '/revoke') return json(200, {})
  // Google Calendar
  if (url.host === 'www.googleapis.com' && url.pathname.startsWith('/calendar/v3')) {
    const auth = new Headers(init.headers).get('authorization') || ''
    if (!auth.startsWith('Bearer at-')) return json(401, { error: { message: 'no auth' } })
    const path = url.pathname.slice('/calendar/v3'.length)
    if (path === '/freeBusy' && method === 'POST') {
      return json(200, { calendars: { primary: { busy: [{ start: '2026-12-06T08:30:00Z', end: '2026-12-06T09:00:00Z' }] } } })
    }
    if (path === '/calendars/primary/events' && method === 'POST') {
      const body = JSON.parse(bodyText)
      const id = `ev${Object.keys(events).length + 1}`
      events[id] = body
      return json(200, { id, htmlLink: `https://calendar.google.com/event?eid=${id}`, hangoutLink: `https://meet.google.com/abc-${id}`, conferenceData: body.conferenceData })
    }
    const m = path.match(/^\/calendars\/primary\/events\/(.+)$/)
    if (m && method === 'PATCH') {
      events[m[1]] = { ...events[m[1]], ...JSON.parse(bodyText) }
      return json(200, { id: m[1] })
    }
    if (m && method === 'DELETE') {
      delete events[m[1]]
      return new Response(null, { status: 204 })
    }
  }
  return json(404, { error: `unmocked ${method} ${url}` })
}

const g = await import('../src/lib/googleCalendar.js')
const consult = await import('../src/lib/consult.js')

test.after(() => {
  globalThis.fetch = realFetch
})

test('before connecting: status says not connected, calendar calls explain how to connect', async () => {
  const status = await g.connectionStatus()
  assert.deepEqual([status.configured, status.connected], [true, false])
  await assert.rejects(() => g.busyTimes(new Date(), new Date(Date.now() + 86400000)), /עדיין לא חובר/)
})

test('connect: a wrong code is refused, the right one stores the refresh token and the account', async () => {
  await assert.rejects(() => g.finishConnect('bad-code'), /Google סירב/)
  const { email } = await g.finishConnect('good-code')
  assert.equal(email, 'meet@petite-dreams.com')
  assert.equal(store.get('google_calendar').refreshToken, 'rt-1')
  const status = await g.connectionStatus()
  assert.deepEqual([status.connected, status.email], [true, 'meet@petite-dreams.com'])
})

test('free/busy: reads the busy times of the calendar with the access token', async () => {
  const busy = await g.busyTimes('2026-12-06T00:00:00Z', '2026-12-07T00:00:00Z')
  assert.deepEqual(busy, [{ start: '2026-12-06T08:30:00Z', end: '2026-12-06T09:00:00Z' }])
  const call = calls.findLast((c) => c.url.includes('/freeBusy'))
  assert.equal(JSON.parse(call.body).timeZone, 'Asia/Jerusalem')
})

test('meeting: created with a Meet link, invitations to the customer and the designer, Israel time', async () => {
  const meeting = await g.createMeeting({
    summary: 'Petite Dreams | פגישת ייעוץ אישי לחדר של נועה',
    description: 'חבילה: ספארי',
    start: '2026-12-06T08:00:00Z',
    end: '2026-12-06T08:30:00Z',
    attendees: ['parent@example.com', 'designer@petite-dreams.com', ''],
  })
  assert.equal(meeting.meetUrl, 'https://meet.google.com/abc-ev1')
  const call = calls.findLast((c) => c.url.includes('/events?'))
  const u = new URL(call.url)
  assert.equal(u.searchParams.get('conferenceDataVersion'), '1')
  assert.equal(u.searchParams.get('sendUpdates'), 'all')
  const body = JSON.parse(call.body)
  assert.equal(body.conferenceData.createRequest.conferenceSolutionKey.type, 'hangoutsMeet')
  assert.deepEqual(body.attendees.map((a) => a.email), ['parent@example.com', 'designer@petite-dreams.com'])
  assert.equal(body.start.timeZone, 'Asia/Jerusalem')
})

test('meeting: moved (guests notified), then cancelled', async () => {
  await g.moveMeeting('ev1', { start: '2026-12-08T08:00:00Z', end: '2026-12-08T08:30:00Z' })
  assert.equal(events.ev1.start.dateTime, '2026-12-08T08:00:00.000Z')
  assert.equal(new URL(calls.findLast((c) => c.method === 'PATCH').url).searchParams.get('sendUpdates'), 'all')
  await g.cancelMeeting('ev1')
  assert.equal(events.ev1, undefined)
})

test('token: one access token is reused until it nearly expires (no refresh per call)', async () => {
  const before = tokenRefreshes
  await g.busyTimes('2026-12-06T00:00:00Z', '2026-12-07T00:00:00Z')
  await g.busyTimes('2026-12-06T00:00:00Z', '2026-12-07T00:00:00Z')
  assert.equal(tokenRefreshes, before)
})

test('slots: the connected calendar busy time is left out; settings are cleaned when saved', async () => {
  const saved = await consult.saveConsultSettings({
    price: -5,
    meetingMinutes: 0,
    weekly: { 0: [{ from: '10:00', to: '12:00' }, { from: '25:00', to: '26:00' }, { from: '14:00', to: '13:00' }], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] },
    blocked: [{ date: 'not-a-date' }, { date: '2026-12-25', note: 'חג' }],
    designers: [{ name: 'דנה', email: 'Dana@Petite-Dreams.com' }, { name: 'בלי מייל', email: 'x' }],
    minNoticeHours: 0,
  })
  assert.equal(saved.price, 0)
  assert.equal(saved.meetingMinutes, 5)
  assert.deepEqual(saved.weekly[0], [{ from: '10:00', to: '12:00' }])
  assert.deepEqual(saved.blocked.map((b) => b.date), ['2026-12-25'])
  assert.deepEqual(saved.designers.map((d) => d.email), ['dana@petite-dreams.com'])
  const busy = await g.busyTimes('2026-12-06T00:00:00Z', '2026-12-07T00:00:00Z')
  const slots = consult.computeSlots(saved, { now: new Date('2026-12-05T08:00:00Z'), busy }).filter((s) => s.day === '2026-12-06')
  assert.deepEqual(slots.map((s) => s.time), ['10:00', '11:00', '11:30']) // 10:30 is busy in Google
})

test('slots: never past the end of the customer eligibility, and taken times are not offered', async () => {
  const settings = await consult.getConsultSettings()
  const now = new Date('2026-12-05T08:00:00Z')
  const until = '2026-12-06T09:00:00Z'
  const slots = consult.computeSlots(settings, { now, until, taken: ['2026-12-06T08:00:00.000Z'] })
  assert.ok(slots.every((s) => s.start <= until))
  assert.ok(!slots.some((s) => s.start === '2026-12-06T08:00:00.000Z'))
})

test('public config shows only what the site needs', async () => {
  const pub = await consult.publicConsultConfig()
  assert.deepEqual(Object.keys(pub).sort(), ['eligibilityDays', 'enabled', 'meetingMinutes', 'price'])
})

test('disconnect: revokes the token and forgets it', async () => {
  await g.disconnect()
  assert.ok(calls.some((c) => c.url.includes('/revoke')))
  assert.equal((await g.connectionStatus()).connected, false)
})
