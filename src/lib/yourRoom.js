import { createHash } from 'node:crypto'
import { HttpError } from './http.js'
import { SECTIONS, sectionForCategory } from './themeProducts.js'

/**
 * Mix & Match + Your Room (V9.3): the rules, with no database and no network.
 * One saved state per purchase: the four choices, the room's details, the photo, the draft visualization and the one
 * the family approved. The options come only from the purchased package; nothing here invents a product or a shade.
 */

/** The same four groups, in the same order, as the customer's screen. */
const ITEM_GROUPS = {
  art: { label: 'תמונות ואיורי קיר', test: /תמונ|איור|פוסטר|הדפס|print|poster|wall art/i },
  rug: { label: 'שטיח', test: /שטיח|\brug\b|carpet/i },
  lamp: { label: 'אהיל תקרה', test: /אהיל|מנורת תקרה|נברשת|תאורת תקרה|pendant|ceiling/i },
}
export const GROUP_KEYS = ['art', 'rug', 'lamp', 'shade']
export const SCENARIOS = ['existing', 'changes', 'new']
export const BED_TYPES = ['recommend', 'crib', 'transition', 'child', 'teen']
export const SAMPLES = ['crib', 'transition', 'child', 'teen', 'two-cribs', 'crib-child', 'two-beds', 'bunk', 'three', 'empty']
export const MIN_SIDE_CM = 100
export const MAX_SIDE_CM = 1500
/** A job older than this did not finish (the server's own limit is shorter). */
export const JOB_MS = 150 * 1000

const isImage = (url) => /^https?:\/\//.test(String(url || '').trim())
const isMarker = (name) => /לסקל/.test(String(name || ''))

/** Every visible product of the package, in the order the customer sees the list. */
export function packageItems(categories) {
  const sections = Object.fromEntries(SECTIONS.map((s) => [s.id, []]))
  for (const category of Array.isArray(categories) ? categories : []) {
    if (isMarker(category?.category)) continue
    for (const item of category?.items || []) if (item?.name && !item.hidden && !isMarker(item.name)) sections[sectionForCategory(category.category)].push(item)
  }
  return SECTIONS.flatMap((s) => sections[s.id])
}

/** The four groups with their real options: the studio's choice first, then only the alternatives it curated. */
export function mixGroups(categories, details = {}) {
  const items = packageItems(categories)
  const groups = []
  for (const [key, { label, test }] of Object.entries(ITEM_GROUPS)) {
    const original = items.find((i) => test.test(i.name) && isImage(i.image))
    if (!original) continue
    const others = (original.alternatives || []).filter((a) => a?.name && isImage(a.image)).slice(0, 2)
    groups.push({ key, label, original, options: [original, ...others] })
  }
  const shades = [{ name: details.wallName || details.wallCode, code: details.wallCode, hex: details.wallHex }, ...(Array.isArray(details.wallShadeOptions) ? details.wallShadeOptions.slice(0, 3) : [])]
  if (shades[0].name) groups.push({ key: 'shade', label: 'גוון הקיר המרכזי', original: shades[0], options: shades.filter((s, i) => i === 0 || (s?.name && /^#[0-9a-f]{6}$/i.test(s.hex || ''))) })
  return groups
}

/** Only an option that exists in the purchased package is accepted. */
export function cleanChoices(raw, groups) {
  const out = {}
  for (const group of groups) {
    const value = raw?.[group.key]
    if (value === undefined || value === null || value === 0) continue
    if (!Number.isInteger(value) || value < 0 || !group.options[value]) throw new HttpError(400, `האפשרות שנבחרה ב״${group.label}״ אינה חלק מהחבילה שלכם`)
    out[group.key] = value
  }
  return out
}

const pickOf = (group, choices) => group.options[choices?.[group.key] ?? 0] || group.original
/** What was really changed, in words: read by Ella and by My Room Story. */
export const pickedNames = (groups, choices) =>
  groups.filter((g) => choices?.[g.key]).map((g) => `${g.label}: ${[pickOf(g, choices).name, pickOf(g, choices).code].filter(Boolean).join(' · ')}`)

export const ageType = (age) => (age < 2 ? 'crib' : age < 4 ? 'transition' : age < 11 ? 'child' : 'teen')

export function emptyRoom() {
  return { revision: 0, choices: {}, picked: [], profile: { scenario: 'existing', beds: [], wardrobe: 'keep', layout: 'keep', length: null, width: null, skip: false }, photo: null, job: null, result: null, approved: null }
}
export function readRoom(saved) {
  const base = emptyRoom()
  if (!saved || typeof saved !== 'object') return base
  return { ...base, ...saved, revision: Number(saved.revision) || 0, choices: saved.choices || saved.saved || {}, profile: { ...base.profile, ...(saved.profile || {}) } }
}

const side = (value, label) => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  if (!Number.isFinite(n) || n < MIN_SIDE_CM || n > MAX_SIDE_CM) throw new HttpError(400, `${label} החדר צריך להיות בסנטימטרים, בין ${MIN_SIDE_CM} ל־${MAX_SIDE_CM}`)
  return Math.round(n)
}

/** The preparation form. One bed decision per child of the package, by position; no names are kept here. */
export function cleanProfile(raw, childCount) {
  const scenario = SCENARIOS.includes(raw?.scenario) ? raw.scenario : 'existing'
  const beds = Array.from({ length: childCount }, (_, i) => {
    const bed = raw?.beds?.[i]
    return { mode: bed?.mode === 'suggest' ? 'suggest' : 'keep', type: BED_TYPES.includes(bed?.type) ? bed.type : 'recommend' }
  })
  const wardrobes = scenario === 'new' ? ['suggest', 'none'] : ['keep', 'suggest', 'none']
  const skip = raw?.skip === true
  return {
    scenario,
    beds,
    wardrobe: wardrobes.includes(raw?.wardrobe) ? raw.wardrobe : wardrobes[0],
    layout: scenario === 'changes' && raw?.layout === 'change' ? 'change' : 'keep',
    length: side(raw?.length, 'אורך'),
    width: side(raw?.width, 'רוחב'),
    skip,
  }
}

const measured = (profile) => !profile.skip && profile.length > 0 && profile.width > 0
/** What is still missing before a visualization, in the customer's words ('' = ready). */
export function missing(room) {
  if (!room.photo) return 'בחרו תמונה או חדר לדוגמה כדי להמשיך.'
  if (room.photo.source === 'sample') return ''
  if (!measured(room.profile) && !room.profile.skip) return 'הזינו מידות או סמנו שתמלאו אותן בהמשך.'
  if (room.profile.layout === 'change' && !measured(room.profile)) return 'כדי לבחון סידור אחר צריך את מידות החדר. אפשר להזין אותן, או להשאיר את הסידור הקיים.'
  return ''
}

/** Per child: keep the bed that is there, or show a bed of this type. A new room has no bed to keep. */
export const bedTargets = (profile, ages = []) =>
  profile.beds.map((bed, i) => (profile.scenario !== 'new' && bed.mode === 'keep' ? 'keep' : bed.type === 'recommend' ? ageType(ages[i] ?? 5) : bed.type))

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)

/** Everything about the room except the four choices. Only what really affects the picture is included. */
export function roomHash(room, ages = []) {
  const { profile, photo } = room
  const changes = profile.scenario !== 'existing'
  return hash([
    photo?.source, photo?.source === 'sample' ? photo.sample : photo?.path,
    profile.scenario,
    changes ? bedTargets(profile, ages) : [],
    changes ? profile.wardrobe : '',
    profile.layout,
    photo?.source === 'sample' ? [] : [profile.skip ? 0 : profile.length, profile.skip ? 0 : profile.width],
  ])
}
/** The exact package as chosen: a different product, picture, quantity, shade or wall recipe is a different manifest. */
export function manifestHash(manifest) {
  return hash([manifest.packageId, manifest.wall, manifest.chosen.map((c) => [c.key, c.name, c.image, c.quantity, c.dimensions]), manifest.fixed.map((f) => [f.name, f.image, f.quantity])])
}

const facts = (item) => ({ name: String(item.name || '').slice(0, 160), image: String(item.image || '').trim(), quantity: Math.max(1, Number(item.quantity) || 1), dimensions: String(item.dimensions || '').slice(0, 120) })

/** The one manifest every consumer of the choices agrees on: the chosen options in place of the originals, never next to them. */
export function buildManifest({ packageId, name, categories, details = {}, groups, choices }) {
  const originals = new Set(groups.map((g) => g.original))
  const shade = groups.find((g) => g.key === 'shade')
  const wall = shade ? pickOf(shade, choices) : null
  return {
    packageId,
    name: String(name || '').slice(0, 160),
    concept: String(details.concept || '').slice(0, 500),
    wall: { layout: details.wallLayout || '', composition: details.composition || '', compositionSize: details.compositionSize || '', shade: wall ? { name: wall.name, code: wall.code || '', hex: wall.hex || '' } : null },
    chosen: groups.filter((g) => g.key !== 'shade').map((g) => ({ key: g.key, label: g.label, ...facts(pickOf(g, choices)), quantity: Math.max(1, Number(g.original.quantity) || 1) })),
    // The wall paint is described once, as the chosen shade; its row on the list may still name the original one.
    fixed: packageItems(categories).filter((i) => !originals.has(i) && !/^צבע(\s|$)|צבע ל?קיר|נירלט|nirlat/i.test(i.name)).map(facts),
  }
}

/** The groups that differ from the last picture; null when the picture was made from another photo or other room details. */
export function changedGroups(room, hashNow, groups) {
  if (!room.result || room.result.room !== hashNow) return null
  return groups.filter((g) => (room.result.choices?.[g.key] ?? 0) !== (room.choices?.[g.key] ?? 0))
}
