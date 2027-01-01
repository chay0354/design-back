import { HttpError } from './http.js'
import crypto from 'node:crypto'
import { getAdmin } from './supabaseAdmin.js'
import { productKey } from './productInfo.js'

/**
 * The design studio (admin › /studio, also on the phone): saved products,
 * images and notes, sorted into folders and linked to packages ("במאגר" of a
 * package until chosen into its product list). Admin-only, in app_settings.
 * Every change is applied to the latest stored list, so the phone and the
 * desktop never overwrite each other's items.
 */

const MAX_ITEMS = 3000

const key = 'studio'
async function read() {
  const { data, error } = await getAdmin().from('app_settings').select('value,updated_at').eq('key', key).maybeSingle()
  if (error) throw error
  const value = data?.value || {}
  return { token: data?.updated_at ?? null, state: {
    items: Array.isArray(value.items) ? value.items : [],
    folders: Array.isArray(value.folders) ? value.folders : [],
  } }
}
export async function studioState() { return (await read()).state }

async function mutate(fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { state, token } = await read()
    const result = fn(state)
    if(state.items.length > MAX_ITEMS || state.folders.length > 200) throw new HttpError(409, 'הספרייה מלאה. לא נשמרו שינויים.')
    const row = {value: state, updated_at: new Date(Math.max(Date.now(), (Date.parse(token || '') || 0)+1)).toISOString()}
    const table = getAdmin().from('app_settings')
    const query = token ? table.update(row).eq('key',key).eq('updated_at',token) : table.insert({key,...row})
    const { data,error } = await query.select('key').maybeSingle()
    if(error && error.code !== '23505') throw error
    if(data) return result
  }
  throw new HttpError(409,'הספרייה עודכנה במכשיר אחר. נסו שוב.')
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
    facts: { ...(existing.facts || {}), ...Object.fromEntries(Object.entries(input.facts || {}).filter(([k,v]) => /^[a-zA-Z]{1,24}$/.test(k) && typeof v === 'string').slice(0,40).map(([k,v])=>[k,str(v,1200)])) },
    updatedAt: new Date().toISOString(),
  }
}

export async function addStudioItem(input) {
  return mutate(state => {
    const listing = productKey(input.url)
    const canonical = input.facts?.skuId && listing ? listing+':'+input.facts.skuId : input.productKey || listing
    const existing = input.kind === 'product' && canonical && state.items.find(i => i.kind === 'product' && (i.productKey === canonical || (productKey(i.url) === listing && (i.facts?.skuId||'')===(input.facts?.skuId||''))))
    if (existing) {
      const nonempty = Object.fromEntries(Object.entries(input).filter(([k,v]) => typeof v !== 'string' || v.trim()))
      delete nonempty.facts
      // Same product can belong to multiple packages; never replace the curated description on re-import.
      const curated=Object.fromEntries(Object.entries(existing).filter(([k,v])=>typeof v!=='string'||v.trim()))
      const item = cleanItem({ ...nonempty, ...curated, facts: { ...input.facts, ...Object.fromEntries(Object.entries(existing.facts||{}).filter(([,v])=>v)) }, themeKeys: [...new Set([...(existing.themeKeys || []), ...list(input.themeKeys)])] }, existing)
      state.items = state.items.map(i=>i.id===item.id?item:i)
      return item
    }
    const item = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...cleanItem({...input, productKey: canonical}) }
    state.items.unshift(item)
    return item
  })
}
export async function updateStudioItem(id,input) {
  return mutate(state=>{
    const index=state.items.findIndex(i=>i.id===id)
    if(index<0)return null
    const next=cleanItem(input,state.items[index])
    // Two models of one product (different SKU) are two library items; the same model twice is a duplicate.
    if(next.kind==='product' && next.url && state.items.some(i=>i.id!==id&&i.kind==='product'&&productKey(i.url)===productKey(next.url)&&(i.facts?.skuId||'')===(next.facts?.skuId||''))) throw new HttpError(409,'המוצר כבר בספרייה')
    state.items[index]=next
    return next
  })
}
export async function deleteStudioItem(id) { return mutate(state=>{state.items=state.items.filter(i=>i.id!==id)}) }
export async function saveFolder({id,name}) {
  return mutate(state=>{
    const clean=str(name,80).trim()
    if(clean && id) state.folders=state.folders.map(f=>f.id===id?{...f,name:clean}:f)
    else if(clean&&!state.folders.some(f=>f.name.trim().toLowerCase()===clean.toLowerCase()))state.folders.push({id:crypto.randomUUID().slice(0,8),name:clean})
    return state.folders
  })
}
export async function deleteFolder(id) {
  return mutate(state=>{
    state.folders=state.folders.filter(f=>f.id!==id)
    state.items=state.items.map(i=>i.folderId===id?{...i,folderId:''}:i)
    return state.folders
  })
}

/** Bookmarks exported from Raindrop (CSV): url, title, note, tags/folder, cover image. */
export async function importRaindropCsv(csv) {
  const rows = parseCsv(String(csv || ''))
  if (rows.length < 2) return { added: 0 }
  const header = rows[0].map((h) => h.trim().toLowerCase())
  const col = (name) => header.indexOf(name)
  return mutate(state => {
  const known = new Set(state.items.map((i) => productKey(i.url)).filter(Boolean))
  let added = 0
  for (const row of rows.slice(1)) {
    const url = str(row[col('url')], 2000).trim()
    if (!/^https?:\/\//.test(url) || known.has(productKey(url))) continue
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
    known.add(productKey(url))
    added += 1
  }
  return { added }
  })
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
