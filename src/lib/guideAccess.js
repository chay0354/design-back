import { getAdmin, unwrap } from './supabaseAdmin.js'
import { getSetting } from './settings.js'
import { ageGroupFor } from './ageShared.js'
import { MAIN_WALL_GUIDE } from './guides/mainWall.js'
import { CORNER_IMAGE, cornersOpen, fromBytea, readCorners } from './guides/corners.js'

/** The age group of a package id (e.g. dinosaurs-boy-3-5-warm-natural → 3-5). Never invented: unknown ids give none. */
export function ageGroupOfPackage(id) {
  const m = String(id || '').match(/(?:^|-)(\d{1,2}-\d{1,2})(?:-|$)/)
  return m ? m[1] : ''
}

/**
 * Guides are viewed in the personal area only, by entitlement checked here on every request (Access rules 26.12):
 * an account with a valid purchase sees the guides; age-group content (Masterclass) opens per purchased age group,
 * cumulative across purchases, never by the child's age in the profile.
 */
export async function guidesFor(user) {
  const db = getAdmin()
  const profile = unwrap(await db.from('petite_profiles').select('purchased_packages, children').eq('id', user.id).maybeSingle())
  const purchased = Array.isArray(profile?.purchased_packages) ? profile.purchased_packages : []
  const entitled = user.isAdmin === true || purchased.length > 0
  // The age group of each package bought: the design age saved with that purchase (not today's age in the profile).
  const entries = Array.isArray(profile?.children) ? profile.children : []
  const ageGroups = Array.from(
    new Set([
      ...purchased.map(ageGroupOfPackage),
      ...entries.filter((c) => c?.packageId && purchased.includes(c.packageId) && Number.isFinite(Number(c.age))).map((c) => ageGroupFor([Number(c.age)])),
    ].filter(Boolean)),
  )
  const [guides, videos] = await Promise.all([getSetting('application_guides').catch(() => []), getSetting('guide_videos').catch(() => [])])
  // Designed Corners: only once the studio opened it; an admin sees it before that, to review it.
  const open = entitled && (await cornersOpen())
  const corners = entitled && (open || user.isAdmin === true) ? await readCorners() : null
  const list = Array.isArray(guides) ? guides : []
  const allowed = (g) => !Array.isArray(g?.ageGroups) || g.ageGroups.length === 0 || user.isAdmin === true || g.ageGroups.some((a) => ageGroups.includes(a))
  return {
    entitled,
    ageGroups,
    // Without entitlement only the titles show (so the toolbox can say what opens with a purchase).
    guides: list.map((g) => (entitled && allowed(g) ? g : { id: g.id, title: g.title, subtitle: g.subtitle, summary: g.summary, body: '', locked: true })),
    videos: entitled && Array.isArray(videos) ? videos.filter((v) => v?.published !== false || user.isAdmin === true) : [],
    // Structured guides (live text; pictures via /api/rooms/guide-asset).
    structured: entitled ? { 'main-wall': MAIN_WALL_GUIDE, ...(corners ? { corners: { ...corners, open } } : {}) } : {},
  }
}

const GUIDE_ASSETS = { 'main-wall': /^(heart|centering|plan-0[1-6]|W0[1-8]|gallery-(C02|C03|C06|CC1|CC2))\.webp$/, corners: CORNER_IMAGE }

/**
 * A private guide picture: only for an entitled account, never from a public path.
 * Read from the private table guide_assets (guide, file); a local private/ copy is used when present.
 */
export async function guideAsset(user, guide, file) {
  const allowed = GUIDE_ASSETS[guide]
  if (!allowed || !allowed.test(String(file || ''))) return null
  const { entitled } = await guidesFor(user)
  if (!entitled || (guide === 'corners' && user.isAdmin !== true && !(await cornersOpen()))) return { forbidden: true }
  const { join } = await import('node:path')
  const { readFile } = await import('node:fs/promises')
  const local = join(process.cwd(), 'private', 'guides', guide, file)
  const fromDisk = await readFile(local).catch(() => null)
  if (fromDisk) return { body: fromDisk }
  // Private table (RLS on, no policies): only the server's service role reads it.
  const { data, error } = await getAdmin().from('guide_assets').select('data').eq('guide', guide).eq('file', file).maybeSingle()
  if (error || !data?.data) return null
  return { body: fromBytea(data.data) }
}
