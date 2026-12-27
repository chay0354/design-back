import { getAdmin, unwrap } from './supabaseAdmin.js'
import { getSetting } from './settings.js'
import { ageGroupFor } from './ageShared.js'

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
  const list = Array.isArray(guides) ? guides : []
  const allowed = (g) => !Array.isArray(g?.ageGroups) || g.ageGroups.length === 0 || user.isAdmin === true || g.ageGroups.some((a) => ageGroups.includes(a))
  return {
    entitled,
    ageGroups,
    // Without entitlement only the titles show (so the toolbox can say what opens with a purchase).
    guides: list.map((g) => (entitled && allowed(g) ? g : { id: g.id, title: g.title, subtitle: g.subtitle, summary: g.summary, body: '', locked: true })),
    videos: entitled && Array.isArray(videos) ? videos : [],
  }
}
