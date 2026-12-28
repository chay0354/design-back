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

function setKids(record, kids) {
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
function dropUnassigned(family, kids) {
  return family.filter((f) => f.removedAt || !kids.some((k) => sameKid(f, k)))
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

/**
 * After a purchase: the new room's kids leave any other active room (a split from a shared room)
 * and the unassigned list. Called with the profile after the new records were pushed.
 */
export function settleAfterPurchase({ children, family }, newRecords, now) {
  const archived = []
  for (const record of newRecords) {
    archived.push(...takeOutOfOtherRooms(children, kidsOf(record), record.roomId, now))
    family = dropUnassigned(family, kidsOf(record))
  }
  return { children, family, archived }
}
