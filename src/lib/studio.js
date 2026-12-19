import { HttpError } from './http.js'
import crypto from 'node:crypto'
import { getSetting, setSetting } from './settings.js'

/**
 * The design studio (admin › /studio, also on the phone): saved products,
 * images and notes, sorted into folders and linked to packages ("במאגר" of a
 * package until chosen into its product list). Admin-only, in app_settings.
 * Every change is applied to the latest stored list, so the phone and the
 * desktop never overwrite each other's items.
 */

const MAX_ITEMS = 3000

export async function studioState() {
  const value = (await getSetting('studio')) || {}
  return {
    items: Array.isArray(value.items) ? value.items : [],
    folders: Array.isArray(value.folders) ? value.folders : [],
  }
}

async function save(state) {
  if (state.items.length > MAX_ITEMS) throw new HttpError(409, 'הספרייה מלאה. לא נשמרו מוצרים חדשים.')
  await setSetting('studio', { items: state.items.slice(0, MAX_ITEMS), folders: state.folders.slice(0, 200) })
  return state
}

const str = (v, max) => String(v ?? '').slice(0, max)
const list = (v, max = 50) => (Array.isArray(v) ? v.map((x) => str(x, 200)).filter(Boolean).slice(0, max) : [])

function cleanItem(input, existing = {}) {
  return {
    ...existing,
    kind: ['product', 'image', 'note'].includes(input.kind) ? input.kind : existing.kind || 'product',
    url: input.url !== undefined ? str(input.url, 2000) : existing.url || '',
    image: input.image !== undefined ? str(input.image, 2000) : existing.image || '',
    title: input.title !== undefined ? str(input.title, 300) : existing.title || '',
    note: input.note !== undefined ? str(input.note, 2000) : existing.note || '',
    price: input.price !== undefined ? str(input.price, 40) : existing.price || '',
    supplier: input.supplier !== undefined ? str(input.supplier, 120) : existing.supplier || '',
    productKey: input.productKey !== undefined ? str(input.productKey, 200) : existing.productKey || '',
    folderId: input.folderId !== undefined ? str(input.folderId, 60) : existing.folderId || '',
    themeKeys: input.themeKeys !== undefined ? list(input.themeKeys) : existing.themeKeys || [],
    updatedAt: new Date().toISOString(),
  }
}

export async function addStudioItem(input) {
  const state = await studioState()
  const item = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...cleanItem(input) }
  state.items.unshift(item)
  await save(state)
  return item
}

export async function updateStudioItem(id, input) {
  const state = await studioState()
  const index = state.items.findIndex((i) => i.id === id)
  if (index < 0) return null
  state.items[index] = cleanItem(input, state.items[index])
  await save(state)
  return state.items[index]
}

export async function deleteStudioItem(id) {
  const state = await studioState()
  state.items = state.items.filter((i) => i.id !== id)
  await save(state)
}

export async function saveFolder({ id, name }) {
  const state = await studioState()
  const clean = str(name, 80).trim()
  if (!clean) return state.folders
  if (id) state.folders = state.folders.map((f) => (f.id === id ? { ...f, name: clean } : f))
  // The same name twice (e.g. a double tap) keeps one folder.
  else if (!state.folders.some((f) => f.name.trim().toLowerCase() === clean.toLowerCase())) state.folders.push({ id: crypto.randomUUID().slice(0, 8), name: clean })
  await save(state)
  return state.folders
}

export async function deleteFolder(id) {
  const state = await studioState()
  state.folders = state.folders.filter((f) => f.id !== id)
  state.items = state.items.map((i) => (i.folderId === id ? { ...i, folderId: '' } : i))
  await save(state)
  return state.folders
}

/** Bookmarks exported from Raindrop (CSV): url, title, note, tags/folder, cover image. */
export async function importRaindropCsv(csv) {
  const rows = parseCsv(String(csv || ''))
  if (rows.length < 2) return { added: 0 }
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col = (name) => header.indexOf(name)
  const state = await studioState()
  const known = new Set(state.items.map((i) => i.url).filter(Boolean))
  let added = 0
  for (const row of rows.slice(1)) {
    const url = str(row[col('url')], 2000).trim()
    if (!/^https?:\/\//.test(url) || known.has(url)) continue
    const folderName = str(row[col('folder')] || '', 80).trim()
    let folderId = ''
    if (folderName) {
      let folder = state.folders.find((f) => f.name === folderName)
      if (!folder) {
        folder = { id: crypto.randomUUID().slice(0, 8), name: folderName }
        state.folders.push(folder)
      }
      folderId = folder.id
    }
    const tags = str(row[col('tags')] || '', 300)
    state.items.push({
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      ...cleanItem({ kind: 'product', url, title: row[col('title')], note: [row[col('note')], row[col('excerpt')], tags && `תגיות: ${tags}`].filter(Boolean).join(' · '), image: row[col('cover')], folderId }),
    })
    known.add(url)
    added += 1
  }
  await save(state)
  return { added }
}

/** A small CSV parser (quotes, commas and new lines inside quotes). Exported for tests. */
export function parseCsv(text) {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"'
        i += 1
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim()))
}
