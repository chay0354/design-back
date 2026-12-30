import { createHash } from 'node:crypto'
import { SPATIAL_RULESET } from './spatialRules.js'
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
export const BED_TYPES = ['recommend', 'crib', 'transition', 'child', 'teen', 'montessori', 'single', 'wide_single', 'double', 'bunk', 'trundle', 'loft']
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

export const ageType = (age) => (!Number.isFinite(age) ? 'unknown' : age < 2 ? 'crib' : age < 4 ? 'transition' : age < 11 ? 'child' : 'teen')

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
    return { mode: bed?.mode === 'suggest' ? 'suggest' : 'keep', type: BED_TYPES.includes(bed?.type) ? bed.type : 'recommend', ...(bed?.actual ? {actual:cleanActual(bed.actual)} : {}) }
  })
  const wardrobes = ['keep', 'suggest', 'none']
  const skip = raw?.skip === true
  return {
    scenario,
    beds,
    wardrobe: wardrobes.includes(raw?.wardrobe) ? raw.wardrobe : wardrobes[0],
    layout: scenario === 'changes' && raw?.layout === 'change' ? 'change' : 'keep',
    length: side(raw?.length, 'אורך'),
    width: side(raw?.width, 'רוחב'),
    skip,
    ...(raw?.geometry ? {geometry:cleanGeometry(raw.geometry)} : {}),
  }
}

const measured = (profile) => !profile.skip && profile.length > 0 && profile.width > 0
/** What is still missing before a visualization, in the customer's words ('' = ready). */
export function missing(room) {
  if (!room.photo) return 'בחרו תמונה או חדר לדוגמה כדי להמשיך.'
  if (room.photo.source === 'sample') return ''
  if (!measured(room.profile) && !room.profile.skip) return 'הזינו מידות או סמנו שתמלאו אותן בהמשך.'
  return ''
}

/** Per child: keep the bed that is there, or show a bed of this type. A new room has no bed to keep. */
export const bedTargets = (profile, ages = []) =>
  profile.beds.map((bed, i) => (profile.scenario !== 'new' && bed.mode === 'keep' ? 'keep' : bed.type === 'recommend' ? ageType(ages[i]) : bed.type))

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32)

/** Everything about the room except the four choices. Only what really affects the picture is included. */
export function roomHash(room, ages = []) {
  const { profile, photo } = room
  const changes = profile.scenario !== 'existing'
  return hash([
    SPATIAL_RULESET.revision, ages, changes ? profile.beds : [], profile.geometry,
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
  return hash([manifest.packageId, manifest.ageGroup, manifest.wall, manifest.chosen.map((c) => [c.key, c.name, c.image, c.quantity, c.dimensions, c.variantId]), manifest.fixed.map((f) => [f.name, f.image, f.quantity, f.dimensions, f.variantId])])
}

const facts = (item) => ({ name: String(item.name || '').slice(0, 160), image: String(item.image || '').trim(), quantity: Math.max(1, Number(item.quantity) || 1), dimensions: String(item.dimensions || '').slice(0, 120), variantId: String(item.variant?.skuId || item.variantId || item.variant_id || item.skuId || '').slice(0,160) })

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

const positive = (v) => {
  if(v===null||v===undefined||v==='')return null
  if(!Number.isFinite(Number(v))||Number(v)<=0||Number(v)>1500)throw new HttpError(400,'מידת ריהוט לא תקינה')
  return Number(v)
}
function cleanActual(x){return Object.fromEntries(['width','length','height','openWidth'].map(k=>[k,positive(x[k])]))}
function cleanGeometry(g){
  const rects=(list)=>Array.isArray(list)&&list.length<=40?list.map(r=>{
    if(!r||!Number.isFinite(r.x)||!Number.isFinite(r.y)||r.x<0||r.y<0||r.x>1500||r.y>1500||!positive(r.width)||!positive(r.length))throw new HttpError(400,'נתוני מיקום לא תקינים')
    return {x:r.x,y:r.y,width:Number(r.width),length:Number(r.length),...(Number.isInteger(r.bedIndex)&&r.bedIndex>=0?{bedIndex:r.bedIndex}:{})}
  }):[]
  const passages=Array.isArray(g.passages)&&g.passages.length<=40?g.passages.map(p=>{
    if(!SPATIAL_RULESET.clearance_guidance.some(r=>r.use===p.use)||!positive(p.width))throw new HttpError(400,'נתוני מעבר לא תקינים')
    return {use:p.use,width:Number(p.width)}
  }):[]
  return {complete:g.complete===true, furniture:rects(g.furniture), openings:rects(g.openings), operations:rects(g.operations),passages}
}
const alias={child:'single',teen:'wide_single'}
export function bedDimensions(type,actual={}){
  const entry=SPATIAL_RULESET.bed_defaults.find(x=>x.type===(alias[type]||type))
  if(!entry)return null
  return {type:entry.type,width:actual.width??entry.width_cm,length:actual.length??entry.length_cm,height:actual.height??entry.height_cm,openWidth:actual.openWidth??null,source:actual.width&&actual.length?'actual_exterior':'studio_approximate',dimensionSources:{width:actual.width?'actual_exterior':'studio_approximate',length:actual.length?'actual_exterior':'studio_approximate',height:actual.height?'actual_exterior':entry.height_cm?'studio_approximate':'unknown'},note:entry.note}
}
const overlap=(a,b)=>a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.length&&b.y<a.y+a.length
/** Independently checks supplied geometry only; never derives measurements from an image. */
export function preflight(room,ages=[]){
  const p=room.profile
  const fail=(status,message)=>({status,message,beds:[]})
  const missingInput=missing(room)
  if(missingInput)return fail('NEEDS_INPUT',missingInput)
  const targets=p.scenario==='existing'?ages.map(()=>'keep'):bedTargets(p,ages)
  const beds=targets.map((type,i)=>({child:i+1,age:Number.isFinite(ages[i])?ages[i]:null,type,...(bedDimensions(type,p.beds[i]?.actual)||{})}))
  if(p.scenario!=='existing' && (!ages.length||targets.length!==ages.length||beds.some(b=>b.type==='unknown')))return fail('NEEDS_INPUT','חסר גיל או הרכב שינה. עדכנו את פרטי החדר באזור המשפחה.')
  if(beds.some(b=>['bunk','loft'].includes(b.type)&&(b.age===null||b.age<6))|| (room.photo?.sample==='bunk'&&(!ages.length||ages.some(a=>!Number.isFinite(a)||a<6))))return fail('UNSUPPORTED','מיטה גבוהה אינה מתאימה לילד מתחת לגיל שש או כשגילו לא ידוע. בחרו מיטה נמוכה או חדר לדוגמה אחר.')
  if(beds.some(b=>b.type==='montessori'&&(b.age===null||b.age<1)))return fail('UNSUPPORTED','לתינוק נדרש פתרון שינה מותאם גיל והוראות יצרן; אין להמחיש מיטת רצפה כפתרון שינה לתינוק.')
  if(beds.some(b=>b.type==='trundle'&&!b.openWidth)&&p.layout==='change')return fail('NEEDS_INPUT','להמחשת מיטה נפתחת בסידור אחר נדרשת מידת הפתיחה בפועל.')
  if(measured(p)&&room.photo.source!=='sample'&&beds.some(b=>b.source==='actual_exterior'&&!((b.width<=p.width&&b.length<=p.length)||(b.length<=p.width&&b.width<=p.length))))return fail('UNSUPPORTED','מידות המיטה שהוזנו חורגות ממידות החדר.')
  const clearances=[]
  const g=measured(p)&&room.photo.source==='personal' ? p.geometry : undefined
  if(g){
    const indices=g.furniture.filter(r=>r.bedIndex!==undefined).map(r=>r.bedIndex)
    if(new Set(indices).size!==indices.length||indices.some(i=>i>=beds.length))
      return fail('NEEDS_INPUT','בדקו את שיוך המיטות להרכב החדר.')
    for(const index of indices){
      const r=g.furniture.find(item=>item.bedIndex===index)
      const bed=beds[index]
      if(bed.source==='actual_exterior'&&!((r.width===bed.width&&r.length===bed.length)||(r.width===bed.length&&r.length===bed.width)))
        return fail('NEEDS_INPUT','מידות המיטה שונות מהמידות במיקום שהוזן. בדקו את שתי המדידות.')
      if(bed.type==='keep')Object.assign(bed,{source:'actual_exterior',width:r.width,length:r.length})
    }
    const all=[...g.furniture,...g.openings,...g.operations]
    if(all.some(r=>r.x+r.width>p.width||r.y+r.length>p.length)||g.furniture.some((r,i)=>g.furniture.slice(i+1).some(q=>overlap(r,q))||[...g.openings,...g.operations].some(q=>overlap(r,q))))return fail('UNSUPPORTED','המיקומים שהוזנו חוסמים מעבר או פתיחה, או חורגים מגבולות החדר.')
    clearances.push(...g.passages.map(p=>({use:p.use,actual:p.width,minimum:SPATIAL_RULESET.clearance_guidance.find(r=>r.use===p.use).minimum_cm})))
    const pair = g.furniture.filter(r=>r.bedIndex!==undefined).sort((a,b)=>a.x-b.x)
    if(pair.length===2){
      const [left,right]=pair
      const between = left.x===0 && right.x+right.width===p.width &&
        left.length>left.width && right.length>right.width &&
        left.y<right.y+right.length && right.y<left.y+left.length
      if(between){
        const use='center_between_opposite_parallel_beds'
        const rule=SPATIAL_RULESET.clearance_guidance.find(r=>r.use===use)
        const actual=right.x-left.width
        clearances.push({use,actual,minimum:rule.minimum_cm,comfortable:actual>=rule.comfortable_cm})
      }
    }
    if(clearances.some(c=>c.actual<c.minimum))return fail('UNSUPPORTED','מרווח שנמדד נמוך מערך התכנון המנחה של הסטודיו. בדקו העמדה אחרת; אין מדובר בקביעת תקן בטיחות.')
    if(g.complete&&g.furniture.length&&g.openings.length&&g.operations.length&&g.passages.length&&beds.length&&beds.every((b,i)=>b.source==='actual_exterior'&&indices.includes(i)))
      return {status:'MEASURED_INPUT_CHECKED',clearances,message:'בדיקת התנגשויות בסיסית של הנתונים שהוזנו בלבד; אינה אישור התאמה או בטיחות.',beds,geometry:g}
  }
  return {status:'APPROX_VISUAL_ONLY',...(g?{geometry:g,clearances}:{}),message:'המחשה משוערת להשראה בלבד. אינה מדידה, תוכנית אדריכלית או אישור התאמה ובטיחות.',beds}
}
