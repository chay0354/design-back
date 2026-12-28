/**
 * My Family (QA 22.12, PD_07): pure functions over the profile's room records (petite_profiles.children)
 * and the family list (petite_profiles.family). The rules, all enforced here on the server:
 * - a child is in at most one active room;
 * - no active room is left without children (an emptied room's design moves to the archive, its history stays);
 * - nothing is deleted: purchases, archive records and story stay; a removed profile is only marked removedAt.
 */
import { HttpError } from './http.js'

const normName = (name) => String(name || '').trim().replace(/\s+/g, ' ')

/** A stable key for a child: name, plus the birth date when known. */
export function kidKey(kid) {
  return `${normName(kid?.name)}|${kid?.birthDate || ''}`
}

/** Same child, tolerant of one side not having a birth date yet. */
export function sameKid(a, b) {
  if (normName(a?.name) !== normName(b?.name)) return false
  return !a?.birthDate || !b?.birthDate || a.birthDate === b.birthDate
}

/** The children of a room record (older records have only name/age/gender). */
export function kidsOf(record) {
  if (Array.isArray(record?.roomChildren) && record.roomChildren.length) return record.roomChildren
  return record?.name ? [{ name: record.name, age: record.age, gender: record.gender, ...(record.birthDate ? { birthDate: record.birthDate } : {}) }] : []
}

/** Without a birth date an age is only true for the day it was given: keep that day when the child leaves the record. */
const dated = (kid, record) => (kid.birthDate || kid.ageAt || !record?.purchaseDate ? kid : { ...kid, ageAt: record.purchaseDate })

/** Active room records: one per room (the newest one that is not archived). */
export function activeRooms(children) {
  const byRoom = new Map()
  for (const record of children) {
    if (record.archivedAt) continue
    const key = record.roomId || `name:${record.name}`
    byRoom.set(key, record)
  }
  return [...byRoom.values()]
}

/** Changes who lives in the room. Who it was bought for, and their ages that day, is kept once and never changes. */
function setKids(record, kids) {
  record.purchasedFor ||= kidsOf(record).map((k) => ({ ...k }))
  record.roomChildren = kids
  record.name = kids.map((k) => k.name).join(' ו')
  if (kids[0]) {
    record.age = kids[0].age
    record.gender = kids[0].gender || record.gender
  }
}

function archiveRecord(record, now, archived) {
  if (record.archivedAt) return
  record.archivedAt = now
  record.archivedReason = 'room-emptied'
  if (record.orderItemId) archived.push(record.orderItemId)
}

/** Adds kids to the unassigned list (no duplicates); takes them out of it again when they get a room. */
function addUnassigned(family, kids, now) {
  for (const kid of kids) {
    const existing = family.find((f) => !f.removedAt && sameKid(f, kid))
    if (existing) Object.assign(existing, kid, { unassignedAt: now })
    else family.push({ ...kid, unassignedAt: now })
  }
}
/** A child with an active room is on no other list, also when the profile was once removed from active management. */
function dropUnassigned(family, kids) {
  return family.filter((f) => !kids.some((k) => sameKid(f, k)))
}
const inOtherRoom = (children, roomId, kid) => activeRooms(children).some((r) => r.roomId !== roomId && kidsOf(r).some((k) => sameKid(k, kid)))

/** The records of one purchase in its room (older purchases kept one record per child). */
function recordsOf(children, roomId, orderItemId) {
  const records = children.filter((c) => c.roomId === roomId && c.orderItemId === orderItemId)
  if (!records.length) throw new HttpError(404, 'החבילה לא נמצאה בחדר הזה')
  return records
}

/**
 * Moves the design of exactly one room to the archive. Its children stay in My Family (without an active room),
 * and no other room or purchase is touched.
 */
export function applyArchive({ children, family }, roomId, orderItemId, now) {
  const kids = []
  for (const record of recordsOf(children, roomId, orderItemId)) {
    if (!record.archivedAt) record.archivedAt = now
    kids.push(...kidsOf(record).map((k) => dated(k, record)))
  }
  const next = [...family]
  if (!activeRooms(children).some((r) => r.roomId === roomId)) addUnassigned(next, kids.filter((k) => !inOtherRoom(children, roomId, k) && !next.some((f) => f.removedAt && sameKid(f, k))), now)
  return { children, family: next, archived: [orderItemId] }
}

/**
 * Brings an already bought design back as the room's current one, with no new purchase. The design that was current moves
 * to the archive. The children are the ones who live in the room today, not the ones it was once bought for.
 */
export function applyRestore({ children, family }, roomId, orderItemId, now) {
  const targets = recordsOf(children, roomId, orderItemId)
  if (targets.every((r) => !r.archivedAt)) return { children, family, archived: [], restored: orderItemId }
  const inRoom = children.filter((c) => c.roomId === roomId)
  const current = inRoom.filter((c) => !c.archivedAt && c.orderItemId !== orderItemId)
  const latest = current.length ? current : [inRoom.reduce((a, b) => (String(b.archivedAt || '') > String(a.archivedAt || '') ? b : a))]
  const kids = []
  for (const record of latest) for (const kid of kidsOf(record)) if (!kids.some((k) => sameKid(k, kid)) && !inOtherRoom(children, roomId, kid)) kids.push(dated(kid, record))
  if (!kids.length) throw new HttpError(409, 'הילדים של החדר הזה משויכים כרגע לחדר אחר. אפשר להסיר את השיוך ב״עדכון הרכב החדר״, ואז להחזיר את החבילה.')
  const archived = []
  for (const record of current) {
    record.archivedAt = now
    if (record.orderItemId) archived.push(record.orderItemId)
  }
  for (const record of targets) {
    delete record.archivedAt
    delete record.archivedReason
  }
  if (targets.length === 1) setKids(targets[0], kids)
  return { children, family: dropUnassigned(family, kids), archived, restored: orderItemId }
}

/**
 * Takes the given kids out of every active room except `keepRoomId`. Rooms left empty move to the archive.
 * Returns the order item ids that must be archived too.
 */
export function takeOutOfOtherRooms(children, kids, keepRoomId, now) {
  const archived = []
  for (const record of activeRooms(children)) {
    if (record.roomId && record.roomId === keepRoomId) continue
    const before = kidsOf(record)
    const left = before.filter((k) => !kids.some((moved) => sameKid(moved, k)))
    if (left.length === before.length) continue
    if (left.length === 0) archiveRecord(record, now, archived)
    else setKids(record, left)
  }
  return archived
}

/**
 * Sets a room's children (the composition screen). Kids removed from it become unassigned;
 * kids taken from another room leave that room (an emptied room moves to the archive).
 */
export function applyComposition({ children, family }, roomId, kids, now) {
  const target = activeRooms(children).find((r) => r.roomId === roomId)
  if (!target) throw new HttpError(404, 'החדר לא נמצא')
  if (!kids.length) throw new HttpError(400, 'בחדר פעיל צריך להיות לפחות ילד אחד. להסרת החדר יש להשתמש ב״הסרת חדר״.')
  const keys = new Set()
  for (const kid of kids) {
    const key = kidKey(kid)
    if (keys.has(key)) throw new HttpError(400, `${kid.name} מופיע/ה פעמיים`)
    keys.add(key)
  }
  const removed = kidsOf(target).filter((k) => !kids.some((n) => sameKid(n, k))).map((k) => dated(k, target))
  kids = kids.map((kid) => {
    if (kid.birthDate) return kid
    const known = activeRooms(children).flatMap((r) => kidsOf(r).map((k) => dated(k, r))).find((k) => sameKid(k, kid)) || family.find((f) => !f.removedAt && sameKid(f, kid))
    return known?.ageAt ? { ...kid, age: known.age, ageAt: known.ageAt } : kid
  })
  const archived = takeOutOfOtherRooms(children, kids, roomId, now)
  setKids(target, kids)
  let nextFamily = dropUnassigned(family, kids)
  addUnassigned(nextFamily, removed, now)
  return { children, family: nextFamily, archived }
}

/**
 * Removes a room from the active rooms. Its kids join another active room (`moveTo` = roomId)
 * or stay in the family with no active room. The design moves to the archive; nothing is deleted.
 */
export function applyRoomRemoval({ children, family }, roomId, moveTo, now) {
  const rooms = activeRooms(children)
  const target = rooms.find((r) => r.roomId === roomId)
  if (!target) throw new HttpError(404, 'החדר לא נמצא')
  const kids = kidsOf(target).map((k) => dated(k, target))
  const archived = []
  archiveRecord(target, now, archived)
  target.archivedReason = 'room-removed'
  let nextFamily = family
  if (moveTo) {
    const destination = rooms.find((r) => r.roomId === moveTo && r !== target)
    if (!destination) throw new HttpError(400, 'החדר שנבחר לצירוף אינו פעיל')
    const merged = [...kidsOf(destination)]
    for (const kid of kids) if (!merged.some((k) => sameKid(k, kid))) merged.push(kid)
    setKids(destination, merged)
  } else {
    nextFamily = [...family]
    addUnassigned(nextFamily, kids, now)
  }
  return { children, family: nextFamily, archived }
}

/** Removes a child with no active room from active management (marked, never deleted). */
export function applyProfileRemoval({ children, family }, kid, now) {
  if (activeRooms(children).some((r) => kidsOf(r).some((k) => sameKid(k, kid)))) {
    throw new HttpError(400, 'אפשר להסיר פרופיל רק כשאינו משויך לחדר פעיל')
  }
  const entry = family.find((f) => !f.removedAt && sameKid(f, kid))
  if (!entry) throw new HttpError(404, 'הפרופיל לא נמצא')
  entry.removedAt = now
  return { children, family }
}

/** Brings a removed profile back to active management; it waits without an active room until one is chosen. */
export function applyProfileReturn({ children, family }, kid, now) {
  const entry = family.find((f) => f.removedAt && sameKid(f, kid))
  if (!entry) throw new HttpError(404, 'הפרופיל לא נמצא')
  if (activeRooms(children).some((r) => kidsOf(r).some((k) => sameKid(k, entry))) || family.some((f) => !f.removedAt && sameKid(f, entry))) {
    return { children, family: family.filter((f) => f !== entry) }
  }
  delete entry.removedAt
  entry.unassignedAt = now
  return { children, family }
}

/** Whole years from a YYYY-MM-DD birth date, or null when it is missing or not a real past day. */
export function ageFromBirthDate(value, today = new Date()) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [y, m, d] = value.split('-').map(Number)
  const born = new Date(Date.UTC(y, m - 1, d))
  if (born.getUTCFullYear() !== y || born.getUTCMonth() !== m - 1 || born.getUTCDate() !== d) return null
  if (born.getTime() > today.getTime()) return null
  let age = today.getUTCFullYear() - y
  if (today.getUTCMonth() + 1 < m || (today.getUTCMonth() + 1 === m && today.getUTCDate() < d)) age -= 1
  return age
}

/** One child's age today; `iso` is the day the age was given when the child has no date of its own. */
export function ageToday(kid, iso, today = new Date()) {
  const years = (from) => {
    const at = new Date(from)
    return Number.isNaN(at.getTime()) ? 0 : Math.max(0, (today.getTime() - at.getTime()) / (365.25 * 24 * 60 * 60 * 1000))
  }
  return ageFromBirthDate(kid.birthDate, today) ?? Math.floor(Number(kid.age) + years(kid.ageAt || iso))
}

/** Today's age of every child in active management: a birth date wins, otherwise the years since the age was given. */
export function agesToday({ children = [], family = [] }, today = new Date()) {
  const known = []
  const add = (kid, iso) => {
    if (known.some((k) => sameKid(k, kid)) || family.some((f) => f.removedAt && sameKid(f, kid))) return
    const age = ageToday(kid, iso, today)
    if (Number.isFinite(age)) known.push({ name: kid.name, birthDate: kid.birthDate, age })
  }
  for (const record of [...activeRooms(children), ...[...children].reverse()]) for (const kid of kidsOf(record)) add(kid, record.purchaseDate)
  for (const kid of family) if (!kid.removedAt) add(kid, kid.unassignedAt)
  return known.map((k) => k.age)
}

/**
 * After a purchase: the new room's kids leave any other active room (a split from a shared room)
 * and the unassigned list. Called with the profile after the new records were pushed.
 */
export function settleAfterPurchase({ children, family }, newRecords, now) {
  const archived = []
  const known = [...children.filter((c) => !newRecords.includes(c)).flatMap(kidsOf), ...family].filter((k) => k.birthDate)
  for (const record of newRecords) {
    // The questionnaire asks for an age only: a birth date the family already gave stays with the child.
    if (record.roomChildren) {
      record.roomChildren = record.roomChildren.map((kid) => {
        const same = kid.birthDate ? null : known.find((k) => sameKid(k, kid) && Math.abs(ageToday(k, now, new Date(now)) - kid.age) <= 1)
        return same ? { ...kid, birthDate: same.birthDate } : kid
      })
    }
    archived.push(...takeOutOfOtherRooms(children, kidsOf(record), record.roomId, now))
    family = dropUnassigned(family, kidsOf(record))
  }
  return { children, family, archived }
}
