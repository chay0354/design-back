import { getAdmin } from '../supabaseAdmin.js'
import { getSetting, setSetting } from '../settings.js'
import { HttpError } from '../http.js'

/**
 * DESIGNED CORNERS. The text and pictures live only in the private table guide_assets: this repository is public,
 * and guides may not have a public copy (Access rules 26.12). The studio uploads one file, reviews it, then opens it.
 */
const GUIDE = 'corners'
const TEXT = 'guide.json'
export const CORNER_IMAGE = /^\d{2}-[a-z0-9-]{1,40}\.webp$/

const text = (value, max, field) => {
  const v = typeof value === 'string' ? value.trim() : ''
  if (!v || v.length > max) throw new HttpError(400, `קובץ המדריך לא תקין: ${field}`)
  return v
}

/** Accepts only the known fields, and only pictures that are really in the file. */
export function cleanCornersFile(body) {
  const images = {}
  for (const [name, data] of Object.entries(body?.images || {})) {
    const file = name + '.webp'
    if (!CORNER_IMAGE.test(file)) throw new HttpError(400, `שם תמונה לא תקין: ${name.slice(0, 40)}`)
    const raw = Buffer.from(String(data), 'base64')
    if (raw.length > 400_000 || raw.toString('latin1', 0, 4) !== 'RIFF' || raw.toString('latin1', 8, 12) !== 'WEBP') throw new HttpError(400, `תמונה לא תקינה: ${name}`)
    images[file] = raw
  }
  const g = body?.guide || {}
  if (!Array.isArray(g.chapters) || !g.chapters.length || g.chapters.length > 8) throw new HttpError(400, 'קובץ המדריך לא תקין: פרקים')
  const guide = {
    title: text(g.title, 80, 'כותרת'),
    subtitle: text(g.subtitle, 200, 'כותרת משנה'),
    closing: text(g.closing, 200, 'סיום'),
    chapters: g.chapters.map((c) => {
      if (!Array.isArray(c?.corners) || !c.corners.length || c.corners.length > 20) throw new HttpError(400, 'קובץ המדריך לא תקין: פינות')
      return {
        n: typeof c.n === 'string' ? c.n.slice(0, 4) : '',
        title: text(c.title, 80, 'שם פרק'),
        corners: c.corners.map((x) => {
          const image = text(x?.image, 50, 'תמונה')
          if (!images[image + '.webp']) throw new HttpError(400, `חסרה תמונה בקובץ: ${image}`)
          return { title: text(x.title, 80, 'שם פינה'), text: text(x.text, 600, 'טקסט פינה'), image }
        }),
      }
    }),
  }
  return { guide, images }
}

const bytea = (buffer) => '\\x' + buffer.toString('hex')
export const fromBytea = (raw) => (String(raw).startsWith('\\x') ? Buffer.from(String(raw).slice(2), 'hex') : Buffer.from(String(raw), 'base64'))

export async function saveCorners(body) {
  const { guide, images } = cleanCornersFile(body)
  const at = new Date().toISOString()
  // A changed guide has to be reviewed again before customers see it.
  await setSetting('corners_guide', { open: false, at })
  const rows = Object.entries(images).map(([file, data]) => ({ guide: GUIDE, file, data: bytea(data), updated_at: at }))
  rows.push({ guide: GUIDE, file: TEXT, data: bytea(Buffer.from(JSON.stringify(guide))), updated_at: at })
  const { error } = await getAdmin().from('guide_assets').upsert(rows, { onConflict: 'guide,file' })
  if (error) throw error
  return cornersState()
}

export async function readCorners() {
  const { data, error } = await getAdmin().from('guide_assets').select('data').eq('guide', GUIDE).eq('file', TEXT).maybeSingle()
  if (error || !data?.data) return null
  try {
    return JSON.parse(fromBytea(data.data).toString('utf8'))
  } catch {
    return null
  }
}

export const cornersOpen = async () => (await getSetting('corners_guide').catch(() => null))?.open === true

export async function cornersState() {
  const [guide, setting] = await Promise.all([readCorners(), getSetting('corners_guide')])
  return {
    uploaded: Boolean(guide),
    open: Boolean(guide) && setting?.open === true,
    at: setting?.at || '',
    corners: guide ? guide.chapters.reduce((n, c) => n + c.corners.length, 0) : 0,
  }
}

export async function openCorners(open) {
  if (open && !(await readCorners())) throw new HttpError(409, 'יש להעלות את קובץ המדריך לפני הפתיחה')
  const setting = await getSetting('corners_guide')
  await setSetting('corners_guide', { ...setting, open: open === true })
  return cornersState()
}
