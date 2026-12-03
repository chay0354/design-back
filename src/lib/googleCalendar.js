import crypto from 'node:crypto'
import { HttpError } from './http.js'
import { getSetting, setSetting } from './settings.js'
import { siteUrl } from './email.js'

/**
 * Google Calendar + Meet for the personal consult service.
 * The business account (meet@) connects once from the admin (OAuth, offline access);
 * the refresh token is kept in app_settings "google_calendar" and the server then checks
 * free/busy time and creates, moves and cancels meetings with a Meet link by itself.
 */
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://www.googleapis.com/calendar/v3'
export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'openid',
  'email',
]
const SETTING = 'google_calendar'

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET)
export const redirectUri = () => process.env.GOOGLE_REDIRECT_URI || 'https://design-back.vercel.app/api/admin/google/callback'

/** A short-lived signed value, so only a connect started from our admin is accepted. */
function sign(value) {
  return crypto.createHmac('sha256', process.env.GOOGLE_CLIENT_SECRET || 'x').update(value).digest('base64url')
}
export function makeState() {
  const ts = String(Date.now())
  return `${ts}.${sign(ts)}`
}
export function checkState(state) {
  const [ts, mac] = String(state || '').split('.')
  if (!ts || !mac) return false
  const a = Buffer.from(sign(ts))
  const b = Buffer.from(mac)
  return a.length === b.length && crypto.timingSafeEqual(a, b) && Date.now() - Number(ts) < 15 * 60 * 1000
}

export function connectUrl() {
  if (!googleConfigured()) throw new HttpError(503, 'מפתחות Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) לא מוגדרים בשרת')
  const url = new URL(AUTH_URL)
  url.searchParams.set('client_id', process.env.GOOGLE_CLIENT_ID)
  url.searchParams.set('redirect_uri', redirectUri())
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', SCOPES.join(' '))
  url.searchParams.set('access_type', 'offline')
  url.searchParams.set('prompt', 'consent')
  url.searchParams.set('include_granted_scopes', 'true')
  url.searchParams.set('state', makeState())
  return url.toString()
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params }),
    signal: AbortSignal.timeout(15000),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new HttpError(502, `Google סירב: ${json.error_description || json.error || res.status}`)
  return json
}

const emailFromIdToken = (idToken) => {
  try {
    return JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString()).email || ''
  } catch {
    return ''
  }
}

/** Finishes the connect: keeps the refresh token and the connected account's address. */
export async function finishConnect(code) {
  const tokens = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri() })
  const previous = (await getSetting(SETTING).catch(() => null)) || {}
  const refreshToken = tokens.refresh_token || previous.refreshToken
  if (!refreshToken) throw new HttpError(502, 'Google לא החזיר הרשאה קבועה — נסו לחבר שוב')
  const email = emailFromIdToken(tokens.id_token) || previous.email || ''
  await setSetting(SETTING, { refreshToken, email, connectedAt: new Date().toISOString(), scope: tokens.scope || '' })
  cached = { token: tokens.access_token, expires: Date.now() + (Number(tokens.expires_in) || 3000) * 1000 }
  return { email }
}

export async function connectionStatus() {
  const saved = (await getSetting(SETTING).catch(() => null)) || {}
  return { configured: googleConfigured(), connected: Boolean(saved.refreshToken), email: saved.email || '', connectedAt: saved.connectedAt || null }
}

export async function disconnect() {
  const saved = (await getSetting(SETTING).catch(() => null)) || {}
  if (saved.refreshToken) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(saved.refreshToken)}`, { method: 'POST' }).catch(() => null)
  }
  await setSetting(SETTING, {})
  cached = null
}

let cached = null
async function accessToken() {
  if (cached && cached.expires - 60000 > Date.now()) return cached.token
  const saved = (await getSetting(SETTING).catch(() => null)) || {}
  if (!saved.refreshToken) throw new HttpError(503, 'יומן Google עדיין לא חובר (אדמין › ייעוץ אישי › חיבור יומן Google)')
  const tokens = await tokenRequest({ refresh_token: saved.refreshToken, grant_type: 'refresh_token' })
  cached = { token: tokens.access_token, expires: Date.now() + (Number(tokens.expires_in) || 3000) * 1000 }
  return cached.token
}

async function api(path, { method = 'GET', body, query } = {}) {
  const url = new URL(`${API}${path}`)
  for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, String(v))
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  if (res.status === 204) return null
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new HttpError(502, `יומן Google: ${json.error?.message || res.status}`)
  return json
}

/** Busy periods of the given calendars (default: the connected account's own calendar). */
export async function busyTimes(timeMin, timeMax, calendars = ['primary']) {
  const json = await api('/freeBusy', {
    method: 'POST',
    body: { timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(), timeZone: 'Asia/Jerusalem', items: calendars.map((id) => ({ id })) },
  })
  return Object.values(json.calendars || {}).flatMap((c) => (c.busy || []).map((b) => ({ start: b.start, end: b.end })))
}

/** A meeting with its own Google Meet link; invitations go to the guests. */
export async function createMeeting({ summary, description, start, end, attendees = [] }) {
  const event = await api('/calendars/primary/events', {
    method: 'POST',
    query: { conferenceDataVersion: 1, sendUpdates: 'all' },
    body: {
      summary,
      description,
      start: { dateTime: new Date(start).toISOString(), timeZone: 'Asia/Jerusalem' },
      end: { dateTime: new Date(end).toISOString(), timeZone: 'Asia/Jerusalem' },
      attendees: attendees.filter(Boolean).map((email) => ({ email })),
      guestsCanModify: false,
      conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } },
      reminders: { useDefault: true },
    },
  })
  const meet = event.hangoutLink || event.conferenceData?.entryPoints?.find((e) => e.entryPointType === 'video')?.uri || ''
  return { eventId: event.id, meetUrl: meet, htmlLink: event.htmlLink }
}

export async function moveMeeting(eventId, { start, end }) {
  return api(`/calendars/primary/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    query: { sendUpdates: 'all' },
    body: { start: { dateTime: new Date(start).toISOString(), timeZone: 'Asia/Jerusalem' }, end: { dateTime: new Date(end).toISOString(), timeZone: 'Asia/Jerusalem' } },
  })
}

export async function cancelMeeting(eventId) {
  return api(`/calendars/primary/events/${encodeURIComponent(eventId)}`, { method: 'DELETE', query: { sendUpdates: 'all' } })
}

export const adminReturnUrl = (status) => `${siteUrl()}/admin?tab=consult&google=${encodeURIComponent(status)}`
