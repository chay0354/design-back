import { SECTIONS, SECTION_LABEL, sectionForCategory } from './themeProducts.js'
/**
 * Age-wide products (admin › "מוצרים קבועים לפי גיל"), stored as app_packages rows
 * "age-shared:0-2" / "age-shared:3-5" / "age-shared:6-10". Mirrors the site's merge so
 * the copy saved with an order shows the same shopping list the customer bought.
 */

export const AGE_SHARED_IDS = ['age-shared:0-2', 'age-shared:3-5', 'age-shared:6-10']

export function ageGroupFor(ageRange) {
  const age = Array.isArray(ageRange) ? Number(ageRange[0]) : 0
  if (age <= 2) return '0-2'
  if (age <= 5) return '3-5'
  return '6-10'
}

const appliesTo = (item, gender) =>
  !item.hidden && (!Array.isArray(item.genders) || item.genders.length === 0 || item.genders.includes(gender))

export function mergeAgeShared(pkg, sharedByAge) {
  if (!pkg) return pkg
  const extra = sharedByAge[ageGroupFor(pkg.ageRange)] || []
  if (extra.length === 0) return pkg
  const categories = (pkg.shoppingCategories || []).map((c) => ({ ...c, items: [...(c.items || [])] }))
  const links = new Set(categories.flatMap((c) => c.items.map((i) => String(i.link || '').trim())).filter(Boolean))
  for (const sharedCategory of extra) {
    const items = (sharedCategory.items || [])
      .filter((item) => appliesTo(item, pkg.gender))
      .filter((item) => !String(item.link || '').trim() || !links.has(String(item.link).trim()))
      .map(({ genders: _genders, ...item }) => item)
    if (items.length === 0) continue
    // Packages show three fixed sections; an age-wide product joins the matching one.
    const name = SECTION_LABEL[sectionForCategory(sharedCategory.category)]
    const existing = categories.find((c) => String(c.category || '').trim() === name)
    if (existing) existing.items.push(...items)
    else categories.push({ category: name, items })
  }
  const order = (category) => {
    const index = SECTIONS.findIndex((section) => section.label === String(category || '').trim())
    return index < 0 ? SECTIONS.length : index
  }
  categories.sort((a, b) => order(a.category) - order(b.category))
  return { ...pkg, shoppingCategories: categories }
}
