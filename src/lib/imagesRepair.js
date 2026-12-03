import crypto from 'node:crypto'
import { fetchAll, getAdmin } from './supabaseAdmin.js'

/**
 * Broken images in the packages (admin › חבילות › בדיקת תמונות):
 * finds image addresses that no longer load — e.g. files left in an old storage project
 * or shop images that were removed — copies the ones that still load into the site's storage,
 * and (when asked) removes the dead ones so the site shows its own images instead.
 */
const IMAGE_KEYS = new Set(['image', 'images', 'heroImage', 'hero', 'gallery', 'galleryImages', 'teaser', 'closeups', 'roomImage'])
const looksLikeImage = (v) => typeof v === 'string' && /^https?:\/\//.test(v) && !/\/item\/\d+\.html/.test(v)

function currentStorageHost() {
  try {
    return new URL(process.env.SUPABASE_URL || '').host
  } catch {
    return ''
  }
}

/** Every image address in a row's data, with a way to replace or drop it. */
function collect(data) {
  const found = []
  const walk = (node, key, parent, index) => {
    if (Array.isArray(node)) node.forEach((v, i) => walk(v, key, node, i))
    else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, k, node, k)
    else if (IMAGE_KEYS.has(key) && looksLikeImage(node)) found.push({ url: node, parent, index })
  }
  walk(data, '', null, null)
  return found
}

async function loads(url) {
  try {
    const res = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(12000) })
    const type = res.headers.get('content-type') || ''
    return res.ok && /^image\//.test(type)
  } catch {
    return false
  }
}

async function copyToStorage(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) })
  const type = (res.headers.get('content-type') || '').split(';')[0].trim()
  if (!res.ok || !/^image\/(jpeg|png|webp|avif|gif)$/.test(type)) throw new Error('not an image')
  const buffer = Buffer.from(await res.arrayBuffer())
  const ext = { 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif' }[type] || 'jpg'
  const path = `restored/${crypto.createHash('sha1').update(url).digest('hex')}.${ext}`
  const storage = getAdmin().storage.from('package-images')
  const { error } = await storage.upload(path, buffer, { contentType: type, upsert: true })
  if (error) throw error
  return storage.getPublicUrl(path).data.publicUrl
}

export async function repairImages({ apply = false } = {}) {
  const rows = await fetchAll('app_packages', (q) => q.select('id, data'))
  const host = currentStorageHost()
  const checked = new Map() // url -> true/false
  const broken = []
  const moved = []
  const changedRows = []
  for (const row of rows) {
    const refs = collect(row.data)
    if (!refs.length) continue
    let changed = false
    for (const ref of refs) {
      if (!checked.has(ref.url)) checked.set(ref.url, await loads(ref.url))
      const ok = checked.get(ref.url)
      const foreignStorage = /\/storage\/v1\/object\/public\//.test(ref.url) && host && !ref.url.includes(host)
      if (ok && !foreignStorage) continue
      const label = row.data?.name || row.data?.label || row.id
      if (ok && foreignStorage) {
        // Still loads, but lives in another storage project: keep a copy in ours.
        if (apply) {
          try {
            ref.parent[ref.index] = await copyToStorage(ref.url)
            changed = true
          } catch {
            // keep the address as it is
          }
        }
        moved.push({ rowId: row.id, label, url: ref.url })
        continue
      }
      broken.push({ rowId: row.id, label, url: ref.url })
      if (apply) {
        if (Array.isArray(ref.parent)) ref.parent[ref.index] = null
        else ref.parent[ref.index] = ''
        changed = true
      }
    }
    if (apply && changed) {
      const clean = JSON.parse(JSON.stringify(row.data, (_k, v) => (Array.isArray(v) ? v.filter((x) => x !== null) : v)))
      changedRows.push({ id: row.id, data: clean, updated_at: new Date().toISOString() })
    }
  }
  for (let i = 0; i < changedRows.length; i += 20) {
    const { error } = await getAdmin().from('app_packages').upsert(changedRows.slice(i, i + 20))
    if (error) throw error
  }
  return { checked: checked.size, broken, moved, fixedRows: changedRows.length, applied: apply }
}
