import { aliexpressConfigured } from './affiliate/aliexpress.js'
import { aliexpressDetail, aliexpressProductId } from './productVariants.js'
import { pickBestImage, processProductImage } from './productImageProcess.js'
import { studioState, updateStudioItem } from './studio.js'

/**
 * Background preparation of products the builder found (studio › סינון):
 * before they reach the yes / no / maybe review, each gets its best supplier
 * photo, processed onto white (see productImageProcess.js), with the original kept.
 * Only products added since this feature started are processed automatically;
 * older ones are processed from their card ("עיבוד מחדש").
 */
export const PREPARE_SINCE = '2026-12-27T00:00:00.000Z'

const joinUrls = (urls, max = 1200) => {
  const out = []
  let size = 0
  for (const u of urls) {
    if (size + u.length + 1 > max) break
    out.push(u)
    size += u.length + 1
  }
  return out.join('\n')
}

export function needsPreparing(item) {
  return item.kind === 'product' && !item.facts?.sugBy && !item.facts?.imageState && String(item.createdAt || '') >= PREPARE_SINCE && Boolean(item.image || /aliexpress\./i.test(item.url || ''))
}

export async function prepareStudioItem(item) {
  let images = []
  if (aliexpressConfigured() && /aliexpress\./i.test(item.url || '')) {
    const id = await aliexpressProductId(item.url)
    if (id) images = (await aliexpressDetail(id).catch(() => null))?.images || []
  }
  const all = [...new Set([item.image, ...images].filter((u) => /^https?:\/\//.test(u || '')))]
  if (!all.length) throw new Error('אין תמונת ספק')
  const best = item.facts?.skuId&&item.facts?.variantImage?item.facts.variantImage:await pickBestImage(all, { variantImage: item.facts?.variantImage || '' })
  const result = await processProductImage(best, { label: [item.title, item.facts?.variantName].filter(Boolean).join(' · ') })
  return updateStudioItem(item.id, {
    image: result.processed,
    facts: {
      originalImage: result.original,
      processedImage: result.processed,
      imageMethod: result.method,
      imageState: 'done',
      supplierImages: joinUrls(all),
    },
  })
}

/** Processes up to `limit` waiting products within the time budget. */
export async function prepareStudioItems({ limit = 3, budgetMs = 85000 } = {}) {
  const started = Date.now()
  const { items } = await studioState()
  const waiting = items.filter(needsPreparing)
  let done = 0
  let failed = 0
  for (const item of waiting.slice(0, limit)) {
    if (Date.now() - started > budgetMs) break
    try {
      await prepareStudioItem(item)
      done++
    } catch (err) {
      failed++
      await updateStudioItem(item.id, { facts: { imageState: 'failed', imageError: String(err.message || err).slice(0, 200) } }).catch(() => null)
    }
  }
  return { done, failed, remaining: Math.max(0, waiting.length - done - failed) }
}
