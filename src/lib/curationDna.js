/** Prelaunch 09 / PD Design DNA Master V1.4. Rules are a versioned brand
 * baseline, NOT an inference from votes. Supplier facts and visual judgements
 * are separate; neither can manufacture safety, delivery, SKU or dimensions. */
export const DNA_VERSION = 'PD-DNA-1.4-PRELAUNCH09'
export const DEFAULT_QUALITY = 8
export const DNA = [
  'Timeless by Design, Designed to Grow: enduring walls, finishes and main furniture; express the child’s changing story through replaceable styling, art, textile, rugs and lighting.',
  'Refined harmonious colour, including rich, deep, warm and muted colours; not a neutral or Nordic-only palette. Natural materials, rich layers, curated editorial composition, not visual noise.',
  'Wallpaper: tiny subdued motifs or very soft faded larger motifs, low contrast and thin delicate stripes. Never loud contours or thick stripes. It should survive a change of theme.',
  'A controlled motif, not every object themed. Warm Nordic, European vintage, refined romance, Country, Contemporary, Whimsical, Artistic, Playful and Eclectic can all be appropriate.',
  'Reject cheap-looking, garish neon, excessively juvenile licensed characters, generic adult decor for nursery, irrelevant tiny accessories, keychains, switch covers, packaging, advertising and specification-only photos.',
  'Quality means identified real decorative product, right room role, correct model image and coherent proportions. Wall decals must provide meaningful coverage, not a switch sticker. Art, rug and lighting must complement each other.',
  'Age here is DESIGN suitability; never infer child safety, electricity compatibility, stock, dimensions, price or delivery from a photo or title. Warm light 2700–3000K when available, verified specification only.',
  'Use reference aesthetics as features, not copied catalogue assets. Do not label style, theme, colours or age just because the search requested them. No unsupported factual claims.',
].join('\n')
export const SOURCE_PROFILE = [
  { name: 'Petite Dreams', role: 'brand', status: 'defined', evidence: 'DNA Master V1.4 + Prelaunch 09 + existing Studio choices' },
  { name: 'AliExpress', role: 'supplier', status: 'connection_checked_at_runtime' },
  ...['Pinterest של הגר – חדרי ילדים', 'Zara Home Kids', 'Studio McGee – חדרי ילדים', 'RH Baby & Child','Ferm Living Kids','Oeuf','Liewood','Maisonette','The Socialite Family'].map(name=>({name,role:'inspiration',status:'awaiting_authorized_reference'})),
  ...['Raindrop','Google Sheets','WhatsApp export','נירלט','ש.י.ר.ן'].map(name=>({name,role:'catalog',status:'awaiting_verified_feed'})),
]
export const AESTHETICS=['Whimsical','Artistic','Playful','Eclectic']
const HARD = /\b(key[ -]?chains?|key[ -]?rings?|bag charms?|switch (?:cover|sticker|plate)|socket (?:cover|sticker)|miniature dollhouse|dollhouse miniature|phone charm|diy kit|digital download|packing details|size chart)\b|מחזיק מפתחות|כיסוי מתג|מדבקת מתג/i
const ADULT = /\b(adult bedroom|sexy|boudoir|bachelor pad|bar pub|wine poster)\b/i
export function hardRejection(title, context = {}) {
  if(HARD.test(String(title))) return 'פריט זעיר או לא רלוונטי לחבילת עיצוב'
  if(context.age === '0-2' && ADULT.test(String(title))) return 'אמנות או עיצוב לחדר מבוגרים, לא לתינוק'
  return ''
}
const text = v => String(v??'').trim()
const yes = v => ['verified_match','verified','yes'].includes(text(v).toLowerCase())
/** Structured supplier evidence only. Missing does not equal no; separate queue. */
export function supplierIssues(p, category) {
  const f=p.facts||p
  const missing=[]
  if(!text(f.productId)||!text(f.skuId))missing.push('זיהוי SKU מדויק')
  if(!/^https?:\/\//i.test(text(p.url||f.sourceUrl)))missing.push('קישור ספק')
  if(!text(p.image||f.variantImage))missing.push('צילום דגם')
  if(!text(f.variantPrice||p.price)||!text(f.currency||p.currency))missing.push('מחיר ומטבע לדגם')
  if(!text(f.variantSize||f.dimensions||f.width||f.height||f.diameter))missing.push('מידות דגם')
  if(!['in','true'].includes(text(f.availability).toLowerCase()))missing.push('מלאי לדגם')
  if(!yes(f.marketDelivery))missing.push('משלוח SKU לישראל')
  if(!text(f.checkedAt))missing.push('תאריך אימות')
  if(!text(f.source||f.verifiedSource))missing.push('מקור אימות')
  if(category==='מנורה') {
    if(!text(f.lightingKind))missing.push('סוג תאורה')
    if(!text(f.manufacturerEvidence)||!yes(f.marketRequirements)||!yes(f.childUse))missing.push('מפרט ותאימות חשמל ובטיחות')
  }
  return missing
}
export function variantIdentity(item) {
  const f=item.facts||item
  const sku=text(f.skuId)
  const listing=text(f.productId ? 'aliexpress:'+f.productId : item.productKey||item.id)
  return listing && sku ? listing.replace(/^(aliexpress:\d+):.*$/,'$1')+':'+sku : listing
}
export const queueState = (p,category,visual,threshold=DEFAULT_QUALITY) => {
  const hard=hardRejection(p.facts?.originalTitle||p.title,p.context)
  if(hard)return {state:'rejected',reasons:[hard]}
  if(!visual||visual.photoVerified!==true)return {state:'verify',reasons:['לא בוצעה בדיקה חזותית של תמונת הדגם']}
  if(visual.relevant!==true||visual.fit<threshold||visual.imageKind!=='product')return {state:'rejected',reasons:[visual.why||'אינו עומד בסף איכות או צילום דגם']}
  const reasons=supplierIssues(p,category)
  return {state:reasons.length?'verify':'qualified',reasons}
}
