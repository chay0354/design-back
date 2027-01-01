import crypto from 'node:crypto'
import sharp from 'sharp'
import { planStudioTeaser, STUDIO_ANGLE_PROMPT } from './studioMedia.js'
import { HttpError } from './http.js'
import { getAdmin } from './supabaseAdmin.js'
import { getSetting, setSetting } from './settings.js'
import { DEFAULT_IMAGE_MODEL, fetchPackageImage, resolvePackageImageUrl } from './roomVisualizer.js'
import { generateWithFallback } from './geminiModels.js'

/**
 * AI versions of a theme's visualizations and teasers (admin › הדמיות וטיזרים):
 * from one source image, a version for each color scale (and wall covering),
 * using only the references the admin uploaded. Results are drafts — nothing is
 * shown to customers until the admin approves it.
 */


const KEEP = `Mandatory for every edit — keep exactly as in the source image:
- the room structure, camera position, shooting angle and composition;
- furniture size, position and look; windows, doors and floor;
- wall pictures and frames, shelves and decorations, rugs, textiles and lighting;
- exact proportions of the room and every item.
Photorealistic quality of professional architectural photography: sharp, natural textures, realistic shadows,
natural daylight, no yellow color cast, no illustrated or artificial look.
Do not add, remove or change anything that is not explicitly listed for change. Use only the reference images provided.
Edit only the relevant area (as if masked) instead of regenerating the whole image.`

export const DEFAULT_PROMPTS = {
  paint: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: change ONLY the color of the painted wall(s) to the exact paint color given (paint code and reference image). Do not choose a different color.
${KEEP}`,
  coveringReplace: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: the walls have a decorative wall covering. Replace ONLY the covering with the exact covering shown in the covering reference image —
same pattern, color, texture, scale and proportions as the real product. Keep the covering height and extent as in the source. Never invent or recolor the covering.
${KEEP}`,
  paintToCovering: `You are editing a professional interior visualization of a kids' room for PETITE DREAMS.
Task: turn the painted wall into a wall with a decorative adhesive wall covering:
1. Remove the current wall paint color and return the wall to white (unless told otherwise).
2. Apply the decorative covering from the covering reference image on the defined walls, at the defined height (default: the bottom third of the walls),
   continuous behind the furniture and following the room's perspective.
3. Keep the covering's exact pattern, color, texture and proportions as in the real product. Never invent or recolor the covering.
${KEEP}`,
  touchup: `You are making a precise touch-up on a professional interior visualization of a kids' room for PETITE DREAMS.
Apply ONLY the correction described by the designer, using the reference images provided if any.
${KEEP}`,
  teaser: `You are adapting a PETITE DREAMS teaser: a square collage of nine photos in a 3x3 grid that gives a taste of a kids' room design concept.
Rules — follow all of them:
- Keep the 3x3 grid of nine images and the square proportions.
- Keep the package theme and the original design concept.
- Keep the photo quality, the compositions and the teaser style.
- Keep the items that identify the package; do not invent other products.
- Adapt the colors to the chosen color scale, using the exact colors given (not only the scale name).
- Keep natural wood tones and materials that are not meant to change.
- Do not recolor the whole image uniformly.
- Do not reveal the full room visualization.`,
}
// Kept for older callers.
export const DEFAULT_RENDER_PROMPT = DEFAULT_PROMPTS.paint
export const DEFAULT_TEASER_PROMPT = DEFAULT_PROMPTS.teaser

export const DEFAULT_COST_PER_IMAGE = 0.134
const PROMPT_KEYS = Object.keys(DEFAULT_PROMPTS)

export async function getAiSettings() {
  const saved = (await getSetting('ai_design_prompts').catch(() => null)) || {}
  const prompts = Object.fromEntries(PROMPT_KEYS.map((k) => [k, (saved.prompts && saved.prompts[k]) || (k === 'paint' && saved.render) || (k === 'teaser' && saved.teaser) || DEFAULT_PROMPTS[k]]))
  return {
    prompts,
    costPerImage: Number(saved.costPerImage) > 0 ? Number(saved.costPerImage) : DEFAULT_COST_PER_IMAGE,
    model: process.env.GEMINI_IMAGE_MODEL || DEFAULT_IMAGE_MODEL,
  }
}

export async function saveAiSettings({ prompts = {}, costPerImage }) {
  const clean = Object.fromEntries(PROMPT_KEYS.map((k) => [k, String(prompts[k] || '').slice(0, 8000)]))
  await setSetting('ai_design_prompts', {
    prompts: clean,
    costPerImage: Number(costPerImage) > 0 ? Number(costPerImage) : DEFAULT_COST_PER_IMAGE,
  })
}

/** The moodboard JPEG of a render request: the very file the studio approved (same hash), or the request stops with a reason. */
export async function loadMoodboard(ref, ctx, load = loadImage) {
  if (!ref?.url || !/^[0-9a-f]{64}$/.test(String(ref.sha256 || ''))) throw new HttpError(400, 'תמונת המודבורד לא צורפה לבקשת ההדמיה. יש לרענן את הסטודיו ולייצא שוב.')
  const image = await load(ref.url, ctx)
  if (image.mimeType !== 'image/jpeg' || crypto.createHash('sha256').update(Buffer.from(image.data, 'base64')).digest('hex') !== ref.sha256)
    throw new HttpError(409, 'קובץ המודבורד לא תואם לגרסה שאושרה. יש לייצא אותו שוב.')
  return image
}

/** Images may come only from the site or from the package-images storage. */
async function loadImage(url, ctx) {
  const resolved = resolvePackageImageUrl(url, ctx)
  return fetchPackageImage(resolved)
}

/** All independent input pictures must be readable before the paid engine is called. */
export async function loadDesignImages(mode, sourceUrl, refs, ctx, load = loadImage) {
  const extraUrls = (refs.extra || []).slice(0, mode.startsWith('studio-') || refs.studio===true ? 12 : 4)
  return Promise.all([
    mode === 'studio-render' ? loadMoodboard(refs.moodboard, ctx, load) : null,
    mode==='studio-render'&&!sourceUrl ? null : load(sourceUrl, ctx),
    Promise.all(extraUrls.map(async (url, index) => {
      try { return await load(url, ctx) }
      catch (error) {
        const label=String(refs.labels?.[index]||'').slice(0,200)
        throw new HttpError(error?.status||502,'לא ניתן לטעון תמונת מוצר '+(label||String(index+1))+'. יש לבדוק את תמונת המקור לפני ההדמיה.')
      }
    })),
  ])
}

/**
 * Creates one image. mode:
 *   paint            — the base room with this scale's exact wall paint
 *   covering-replace — a base with a covering, covering swapped for this scale's real one
 *   paint-to-covering— the painted base turned into a wall with the covering (bottom third by default)
 *   touchup          — a precise correction on an existing visualization (free prompt + references)
 *   teaser           — the 3x3 teaser in this scale's colors
 */
export async function generateDesignVariant(input, ctx) {
  const settings = await getAiSettings()
  const { sourceUrl, themeName, themeNote, scale, refs = {}, fixNote, prompt } = input
  const mode = input.mode || (input.kind === 'teaser' ? 'teaser' : input.wall === 'covering' ? 'paint-to-covering' : 'paint')
  if(mode==='studio-teaser'){
    const plan=planStudioTeaser(refs.extra,sourceUrl)
    if(!plan.length)throw new HttpError(400,'נדרשת לפחות תמונת מוצר מאושר, שאינה תמונת החדר')
    const pictures=new Map(await Promise.all([...new Set(plan.map(t=>t.url))].map(async url=>[url,Buffer.from((await loadImage(url,ctx)).data,'base64')])))
    const tiles=[]
    for(const [i,tile] of plan.entries()){
      const source=pictures.get(tile.url)
      let img=sharp(source)
      if(tile.detail){
        const meta=await img.metadata()
        const width=meta.width,height=meta.height
        if(!width||!height)throw new HttpError(400,'תמונת מוצר לא תקינה')
        const w=Math.max(1,Math.floor(width*.5)),h=Math.max(1,Math.floor(height*.5))
        const left=Math.min(width-w,Math.floor(width*tile.detail[0])),top=Math.min(height-h,Math.floor(height*tile.detail[1]))
        img=img.extract({left,top,width:w,height:h}).resize(336,336,{fit:'cover'})
      }else img=img.resize(336,336,{fit:'contain',background:'#f5f1eb'})
      tiles.push({input:await img.flatten({background:'#f5f1eb'}).png().toBuffer(),left:4+(i%3)*340,top:4+Math.floor(i/3)*340})
    }
    const output=await sharp({create:{width:1024,height:1024,channels:3,background:'#fff'}}).composite(tiles).jpeg({quality:92}).toBuffer()
    const path='ai-drafts/'+crypto.randomUUID()+'.jpg'
    const storage=getAdmin().storage.from('package-images')
    const {error}=await storage.upload(path,output,{contentType:'image/jpeg',upsert:false})
    if(error)throw error
    return {url:storage.getPublicUrl(path).data.publicUrl,model:'studio-collage'}
  }
  if (!process.env.GEMINI_API_KEY) throw new HttpError(503, 'שירות ה-AI (Gemini) לא מוגדר בשרת')
  const studioPrompt=mode==='studio-render' ? (!sourceUrl ? 'Photorealistic conceptual catalogue room from the approved moodboard and exact referenced products, not a customer room or architectural plan. Use neutral reference architecture, a centered window, 2.40m studio reference ceiling, natural Roman shade and age-appropriate base furniture. No invented purchasable styling items. Follow wall instructions, palette and actual product dimensions; do not invent substitute products.' : 'Photorealistic interior design. Furnish this supplied room with the actual supplied product references. Keep the architecture, centered window and floor; use a 2.40m ceiling, natural Roman shade, camera inside room without doorframe, bed in corner; keep actual dimensions, realistic materials. One painted wall unless designer specifies otherwise. No cornices unless the designer asks for a horizontal moulding on the paint line. Do not invent substitute products; keep locked references exactly.') : mode==='studio-angle' ? STUDIO_ANGLE_PROMPT : ''
  const key = { paint: 'paint', 'covering-replace': 'coveringReplace', 'paint-to-covering': 'paintToCovering', touchup: 'touchup', teaser: 'teaser' }[mode]
  if (!key && !studioPrompt) throw new HttpError(400, 'סוג פעולה לא תקין')
  // Parallel downloads leave time in the function for the actual inference.
  // The approved moodboard image must still pass its hash check.
  const [moodboard, sourceImage, extraImages] = await loadDesignImages(mode,sourceUrl,refs,ctx)
  const colors = (scale?.colors || []).map((c) => `${c.role ? `${c.role}: ` : ''}${c.name} ${c.hex}${c.code ? ` (code ${c.code})` : ''}`).join('; ')

  const parts = [{ text: studioPrompt || settings.prompts[key] }]
  if (themeName) parts.push({ text: `Theme: ${themeName}.${scale?.name ? ` Color scale: ${scale.name} — colors: ${colors}.` : ''}` })
  if (mode === 'paint') {
    parts.push({ text: `Exact wall paint: ${refs.colorName || 'see reference'}${refs.colorCode ? `, paint code ${refs.colorCode}` : ''}${refs.colorImage ? ' (see the paint reference image)' : ''}.` })
  }
  if (mode === 'covering-replace' || mode === 'paint-to-covering') {
    parts.push({
      text:
        `Wall covering: ${refs.coveringName || 'see reference'}.` +
        (mode === 'paint-to-covering' ? ` Height: ${refs.coveringHeight || 'the bottom third of the walls'}. Walls: ${refs.coveringWalls || 'the walls shown, continuous behind the furniture'}.` : '') +
        (refs.coveringNotes ? ` Application notes: ${refs.coveringNotes}.` : ''),
    })
  }
  if (themeNote) parts.push({ text: `Package note: ${themeNote}` })
  if (refs.note) parts.push({ text: `Version note: ${refs.note}` })
  if (prompt) parts.push({ text: `Designer's instruction for this edit: ${prompt}` })
  if (fixNote) parts.push({ text: `Correction requested by the designer for this attempt: ${fixNote}` })

  if(sourceImage)parts.push({ text: mode === 'touchup' ? 'Visualization to correct:' : 'Source image (edit this one):' }, { inlineData: sourceImage })
  if (mode === 'paint' && refs.colorImage) parts.push({ text: 'Exact paint color reference:' }, { inlineData: await loadImage(refs.colorImage, ctx) })
  if ((mode === 'covering-replace' || mode === 'paint-to-covering') && refs.coveringImage) {
    parts.push({ text: 'Real wall covering reference — use exactly this pattern and color:' }, { inlineData: await loadImage(refs.coveringImage, ctx) })
  }
  if (moodboard) {
    if (refs.brief) parts.push({ text: `Approved design decisions:\n${String(refs.brief).slice(0, 7000)}` })
    parts.push(
      { text: 'Approved moodboard of this exact version. Use it for the complete item selection, materials, palette and mood. It is a flat board, not a room: do not copy its layout, captions or frames. For the exact shape, size and finish of a product, its own reference below decides.' },
      { inlineData: moodboard },
    )
  }
  for (const [index,extra] of extraImages.entries()) parts.push({ text: 'Additional reference: '+String(refs.labels?.[index]||'').slice(0,350) }, { inlineData: extra })

  if(mode==='studio-angle')parts.push({text:'FINAL PRIORITY: '+STUDIO_ANGLE_PROMPT})

  const { json, model } = await generateWithFallback(
    'image',
    { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'] } },
    { timeoutMs: 100000, timeoutMessage: 'היצירה לקחה יותר מדי זמן — נסו שוב', errorMessage: 'ה-AI לא הצליח ליצור את התמונה', onlyModel: typeof input?.engine === 'string' ? input.engine.slice(0, 80) : '' },
  )
  const image = (json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData
  if (!image) throw new HttpError(502, 'לא התקבלה תמונה מה-AI — נסו שוב או הוסיפו הנחיית תיקון')

  const mimeType = image.mimeType || 'image/png'
  const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png'
  const path = `ai-drafts/${crypto.randomUUID()}.${extension}`
  const storage = getAdmin().storage.from('package-images')
  const { error } = await storage.upload(path, Buffer.from(image.data, 'base64'), { contentType: mimeType, upsert: false })
  if (error) throw error
  return { url: storage.getPublicUrl(path).data.publicUrl, model, ...(moodboard ? { renderRequestId: String(refs.moodboard.renderRequestId || '').slice(0, 60) } : {}) }
}
