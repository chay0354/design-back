import { getSetting, setSetting } from './settings.js'
import { busyTimes, connectionStatus } from './googleCalendar.js'

/**
 * Personal consult service (admin › ייעוץ אישי): one master switch, the price and times,
 * the weekly availability and blocked dates. Free slots = weekly hours (Israel time)
 * minus blocked days, minimum notice, the booking horizon, a daily limit and busy time
 * in the connected Google calendar.
 */
export const CONSULT_DEFAULTS = {
  enabled: true,
  price: 290,
  meetingMinutes: 20,
  slotMinutes: 30,
  eligibilityDays: 90,
  minNoticeHours: 24,
  horizonDays: 30,
  maxPerDay: 4,
  rescheduleHours: 24,
  holdMinutes: 15,
  // 0 = Sunday … 6 = Saturday; each day a list of windows "HH:MM"–"HH:MM".
  weekly: { 0: [{ from: '10:00', to: '12:00' }], 1: [], 2: [{ from: '10:00', to: '12:00' }], 3: [], 4: [{ from: '18:00', to: '20:00' }], 5: [], 6: [] },
  blocked: [],
  designers: [],
}

export async function getConsultSettings() {
  const saved = (await getSetting('consult').catch(() => null)) || {}
  return { ...CONSULT_DEFAULTS, ...saved, weekly: { ...CONSULT_DEFAULTS.weekly, ...(saved.weekly || {}) } }
}

const num = (v, min, max, d) => {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : d
}
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export async function saveConsultSettings(input = {}) {
  const current = await getConsultSettings()
  const weekly = {}
  for (let d = 0; d < 7; d++) {
    const list = Array.isArray(input.weekly?.[d]) ? input.weekly[d] : current.weekly[d] || []
    weekly[d] = list.filter((w) => TIME_RE.test(w?.from) && TIME_RE.test(w?.to) && w.from < w.to).slice(0, 6).map((w) => ({ from: w.from, to: w.to }))
  }
  const next = {
    enabled: input.enabled === undefined ? current.enabled : Boolean(input.enabled),
    price: num(input.price ?? current.price, 0, 100000, 290),
    meetingMinutes: num(input.meetingMinutes ?? current.meetingMinutes, 5, 240, 20),
    slotMinutes: num(input.slotMinutes ?? current.slotMinutes, 10, 240, 30),
    eligibilityDays: num(input.eligibilityDays ?? current.eligibilityDays, 1, 3650, 90),
    minNoticeHours: num(input.minNoticeHours ?? current.minNoticeHours, 0, 720, 24),
    horizonDays: num(input.horizonDays ?? current.horizonDays, 1, 365, 30),
    maxPerDay: num(input.maxPerDay ?? current.maxPerDay, 1, 48, 4),
    rescheduleHours: num(input.rescheduleHours ?? current.rescheduleHours, 0, 720, 24),
    holdMinutes: num(input.holdMinutes ?? current.holdMinutes, 5, 120, 15),
    weekly,
    blocked: (Array.isArray(input.blocked) ? input.blocked : current.blocked)
      .filter((b) => DATE_RE.test(b?.date))
      .slice(0, 400)
      .map((b) => ({ date: b.date, note: String(b.note || '').slice(0, 80) })),
    designers: (Array.isArray(input.designers) ? input.designers : current.designers)
      .filter((d) => d && /\S+@\S+\.\S+/.test(d.email))
      .slice(0, 30)
      .map((d) => ({ id: String(d.id || d.email).slice(0, 60), name: String(d.name || '').slice(0, 80), email: String(d.email).trim().toLowerCase(), active: d.active !== false })),
  }
  await setSetting('consult', next)
  return next
}

/** What the site needs to show (or hide) the service — no internal settings. */
export async function publicConsultConfig() {
  const s = await getConsultSettings()
  return { enabled: s.enabled, price: s.price, meetingMinutes: s.meetingMinutes, eligibilityDays: s.eligibilityDays }
}

const TZ = 'Asia/Jerusalem'

/** Israel's offset from UTC (minutes) at a moment — handles summer / winter time. */
function israelOffset(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(date).map((p) => [p.type, p.value]))
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute)
  return Math.round((asUtc - date.getTime()) / 60000)
}

/** "2026-12-06" + "10:30" in Israel time → a Date. */
export function israelTime(day, hhmm) {
  const [y, m, d] = day.split('-').map(Number)
  const [h, min] = hhmm.split(':').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, h, min))
  return new Date(guess.getTime() - israelOffset(guess) * 60000)
}

/** The calendar day in Israel of a moment, "YYYY-MM-DD". */
export function israelDay(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

const addMinutes = (hhmm, minutes) => {
  const [h, m] = hhmm.split(':').map(Number)
  const t = h * 60 + m + minutes
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/**
 * Free slots from now to the horizon (or `until`, e.g. the end of a customer's eligibility).
 * `taken` are bookings already holding a time (start ISO strings).
 */
export function computeSlots(settings, { now = new Date(), until = null, busy = [], taken = [] } = {}) {
  const slots = []
  const earliest = now.getTime() + settings.minNoticeHours * 3600000
  const horizonEnd = now.getTime() + settings.horizonDays * 86400000
  const last = Math.min(horizonEnd, until ? new Date(until).getTime() : Infinity)
  const blocked = new Set(settings.blocked.map((b) => b.date))
  const busyRanges = busy.map((b) => [new Date(b.start).getTime(), new Date(b.end).getTime()])
  const takenByDay = {}
  for (const t of taken) {
    const day = israelDay(new Date(t))
    takenByDay[day] = (takenByDay[day] || 0) + 1
  }
  const takenSet = new Set(taken.map((t) => new Date(t).getTime()))
  for (let i = 0; i <= settings.horizonDays + 1; i++) {
    const day = israelDay(new Date(now.getTime() + i * 86400000))
    if (blocked.has(day)) continue
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
    let count = takenByDay[day] || 0
    for (const w of settings.weekly[weekday] || []) {
      for (let t = w.from; addMinutes(t, settings.slotMinutes) <= w.to; t = addMinutes(t, settings.slotMinutes)) {
        if (count >= settings.maxPerDay) break
        const start = israelTime(day, t)
        const s = start.getTime()
        const e = s + settings.slotMinutes * 60000
        if (s < earliest || s > last || takenSet.has(s)) continue
        if (busyRanges.some(([bs, be]) => s < be && e > bs)) continue
        slots.push({ start: start.toISOString(), end: new Date(e).toISOString(), day, time: t })
        count += 1
      }
    }
  }
  return slots.sort((a, b) => a.start.localeCompare(b.start))
}

/** Free slots, also leaving out busy time in the connected Google calendar. */
export async function availableSlots({ until = null, taken = [] } = {}) {
  const settings = await getConsultSettings()
  const now = new Date()
  let busy = []
  let calendar = 'not-connected'
  if ((await connectionStatus()).connected) {
    try {
      busy = await busyTimes(now, new Date(now.getTime() + (settings.horizonDays + 1) * 86400000))
      calendar = 'checked'
    } catch (err) {
      calendar = `error: ${err.message}`
    }
  }
  return { slots: computeSlots(settings, { now, until, busy, taken }), calendar }
}
