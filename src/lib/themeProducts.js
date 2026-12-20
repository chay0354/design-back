/**
 * Theme product lists ("רשימת מוצרים ראשית"), stored as app_packages rows
 * "theme-products:<gender>:<age>:<themeId>". Mirrors the site's
 * design-front/src/data/themeProducts.ts — keep the two in step.
 *
 * Each color scale × wall type inherits the main list; layers hold only the
 * adjustments, broadest first: wall:<paint|covering>, scale:<id>, variant:<id>:<wall>.
 */

export const SECTIONS = [
  { id: 'base', label: 'מוצרי בסיס' },
  { id: 'magic', label: 'משלימים את הקסם' },
  { id: 'furniture', label: 'ריהוט משלים לבחירה' },
]
export const SECTION_LABEL = Object.fromEntries(SECTIONS.map((s) => [s.id, s.label]))
export const THEME_PRODUCTS_PREFIX = 'theme-products:'

const GENDERS = ['boy', 'girl', 'unisex']
const AGES = ['0-2', '3-5', '6-10', '11-17']
// Packages saved before the catalog: "<base>-boy-<scale>" are the boys 0-2 themes.
const LEGACY_THEMES = { animals: 'safari', adventures: 'adventures', 'sea-ships': 'sea-ships', transport: 'transport' }

export const normalizeWall = (value) => (value === 'covering' ? 'covering' : 'paint')
export const themeProductsRowId = (gender, ageId, themeId) => `${THEME_PRODUCTS_PREFIX}${gender}:${ageId}:${themeId}`
export const isThemeProductsRowId = (id) => String(id || '').startsWith(THEME_PRODUCTS_PREFIX)

/** "<theme>-<gender>-<age>-<scale>" (or a legacy id) → its theme row id and color scale. */
export function versionForPackageId(id) {
  const value = String(id || '')
  for (const gender of GENDERS) {
    for (const ageId of AGES) {
      const marker = `-${gender}-${ageId}-`
      const idx = value.indexOf(marker)
      if (idx <= 0) continue
      const themeId = value.slice(0, idx)
      const scaleId = value.slice(idx + marker.length)
      if (themeId && scaleId) return { rowId: themeProductsRowId(gender, ageId, themeId), gender, ageId, themeId, scaleId }
    }
  }
  for (const [base, themeId] of Object.entries(LEGACY_THEMES)) {
    const prefix = `${base}-boy-`
    if (value.startsWith(prefix) && value.length > prefix.length) {
      return { rowId: themeProductsRowId('boy', '0-2', themeId), gender: 'boy', ageId: '0-2', themeId, scaleId: value.slice(prefix.length) }
    }
  }
  return null
}

export function sectionForCategory(name) {
  const text = String(name || '')
  if (/ריהוט/.test(text)) return 'furniture'
  if (/בסיס|טקסטיל|צבע|קיר|תאורה/.test(text)) return 'base'
  return 'magic'
}

function defaultWallItem(scale, wall) {
  if (wall !== 'paint' || !scale) return null
  const colors = Array.isArray(scale.colors) ? scale.colors : []
  const swatch = colors.find((c) => /קיר/.test(c.roleLabel || '')) || colors[0]
  if (!swatch) return null
  return { id: 'wall', name: `צבע לקיר המרכזי: ${swatch.name}`, link: '', notes: swatch.code ? `קוד גוון: ${swatch.code}` : '', image: '' }
}

/** The customer's list for one version: three sections, without removed or hidden items. */
export function resolveShoppingCategories(products, scaleId, wallValue, scale) {
  const wall = normalizeWall(wallValue)
  const layers = [`wall:${wall}`, `scale:${scaleId}`, `variant:${scaleId}:${wall}`]
    .map((key) => products?.layers?.[key])
    .filter(Boolean)
  const out = { base: [], magic: [], furniture: [] }
  for (const { id: section } of SECTIONS) {
    for (const masterItem of products?.master?.[section] || []) {
      let item = masterItem
      let removed = false
      for (const layer of layers) {
        if ((layer.removed || []).includes(masterItem.id)) removed = true
        else if (layer.replaced?.[masterItem.id]) {
          removed = false
          item = layer.replaced[masterItem.id]
        }
      }
      if (!removed) out[section].push(item)
    }
  }
  layers.forEach((layer, index) => {
    for (const { section, item } of layer.added || []) {
      let current = item
      let removed = false
      for (const later of layers.slice(index + 1)) {
        if ((later.removed || []).includes(item.id)) removed = true
        else if (later.replaced?.[item.id]) {
          removed = false
          current = later.replaced[item.id]
        }
      }
      if (!removed && out[section]) out[section].push(current)
    }
  })
  const wallItem = products?.wallItems?.[`${scaleId}:${wall}`] || defaultWallItem(scale, wall)
  if (wallItem) out.base.unshift(wallItem)

  return SECTIONS.map(({ id, label }) => ({
    category: label,
    items: out[id].filter((item) => item && !item.hidden).map(({ id: _id, ...rest }) => rest),
  })).filter((category) => category.items.length > 0)
}

/** Every product with a link in a theme list, with where it is used (for the link check). */
export function themeLinks(products) {
  const found = []
  const add = (item, where, section) => {
    const url = String(item?.link || '').trim()
    if (/^https?:\/\//i.test(url) && !item.hidden) found.push({ url, name: item.name || '', where, section })
  }
  for (const { id, label } of SECTIONS) for (const item of products?.master?.[id] || []) add(item, 'רשימה ראשית', label)
  for (const [key, layer] of Object.entries(products?.layers || {})) {
    for (const item of Object.values(layer.replaced || {})) add(item, layerLabel(key), 'החלפה')
    for (const { section, item } of layer.added || []) add(item, layerLabel(key), SECTION_LABEL[section] || '')
  }
  for (const [key, item] of Object.entries(products?.wallItems || {})) add(item, `פריט קיר · ${key.replace(':', ' · ')}`, SECTION_LABEL.base)
  return found
}

function layerLabel(key) {
  if (key === 'wall:paint') return 'כל גרסאות הצביעה'
  if (key === 'wall:covering') return 'כל גרסאות החיפוי'
  if (key.startsWith('scale:')) return `גוון ${key.slice(6)}`
  if (key.startsWith('variant:')) return `גרסה ${key.slice(8).replace(':', ' · ')}`
  return key
}

/** Replaces a link everywhere in a theme list (main list, adjustments, wall items). Returns [products, count]. */
export function swapThemeLink(products, oldUrl, newUrl) {
  let count = 0
  const swap = (item) => {
    if (item && String(item.link || '').trim() === oldUrl) {
      count += 1
      return { ...item, link: newUrl }
    }
    return item
  }
  if (!products) return [products, 0]
  const next = {
    ...products,
    master: Object.fromEntries(Object.entries(products.master || {}).map(([k, items]) => [k, (items || []).map(swap)])),
    layers: Object.fromEntries(
      Object.entries(products.layers || {}).map(([key, layer]) => [
        key,
        {
          ...layer,
          replaced: Object.fromEntries(Object.entries(layer.replaced || {}).map(([id, item]) => [id, swap(item)])),
          added: (layer.added || []).map((a) => ({ ...a, item: swap(a.item) })),
        },
      ]),
    ),
    wallItems: Object.fromEntries(Object.entries(products.wallItems || {}).map(([k, item]) => [k, swap(item)])),
  }
  return [next, count]
}

/** The key of an age-wide product inside a theme's adjustments (mirrors the site). */
export const ageSharedKey = (item) => (String(item?.link || '').trim() ? `link:${String(item.link).trim()}` : `name:${String(item?.name || '').trim()}`)

/** Age-wide products as a theme shows them: some removed, some replaced. */
export function adjustAgeShared(categories, products) {
  const adjust = products?.ageShared
  if (!adjust) return categories
  const removed = Array.isArray(adjust.removed) ? adjust.removed : []
  const replaced = adjust.replaced || {}
  return (categories || []).map((category) => ({
    ...category,
    items: (category.items || [])
      .filter((item) => !removed.includes(ageSharedKey(item)))
      .map((item) => {
        const replacement = replaced[ageSharedKey(item)]
        if (!replacement) return item
        const { id: _id, ...rest } = replacement
        return { ...item, ...rest }
      }),
  }))
}
