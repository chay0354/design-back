// AD-05: product search relevance for the studio. AliExpress titles are English; a Hebrew query sent as-is
// returns best sellers of anything (bicycle parts, nail tools). Translate the design vocabulary, then keep only
// results whose title carries the product noun, and say honestly when nothing relevant was found.

// Hebrew design words → English search words. Nouns carry `noun: true` (a result must contain one of them).
const H = (words) => new RegExp('^(?:[הובלמ])?(?:' + words + ')$')
const noun = (words, ...en) => ({ he: H(words), en, noun: true })
// A material, motif, place or colour: results must carry it, so it is never dropped quietly.
const must = (words, ...en) => ({ he: H(words), en })
// A mood word most sellers do not write in the title: it only helps the order.
const soft = (words, ...en) => ({ he: H(words), en, soft: true })
const VOCAB = [
  noun('מנור(?:ה|ות|ת)|אהיל|אהילים|אהילי|גוף|גופי|תאור(?:ה|ת)|נברשת|נברשות', 'lamp', 'light', 'pendant', 'lampshade', 'chandelier', 'sconce', 'lantern'),
  noun('שטיח(?:ים|י)?', 'rug', 'carpet', 'mat'),
  noun('מדף|מדפים|מדפי|מדפון|מדפונים', 'shelf', 'shelves', 'rack', 'bookshelf'),
  noun('וילון|וילונות', 'curtain', 'curtains', 'drape', 'drapes'),
  noun('כרית|כריות', 'cushion', 'pillow'),
  noun('סל|סלים|סלי|סלסל(?:ה|ת|ות)', 'basket', 'storage basket'),
  noun('מסגר(?:ת|ות)', 'frame', 'photo frame'),
  noun('פוסטר|פוסטרים|הדפס|הדפסים|תמונ(?:ה|ות|ת)|איור|איורים|איורי', 'poster', 'print', 'wall art', 'canvas', 'painting', 'picture'),
  noun('מדבק(?:ה|ות|ת)', 'sticker', 'decal', 'wall sticker'),
  noun('טפט|טפטים|טפטי', 'wallpaper', 'wall mural'),
  noun('מרא(?:ה|ות|ת)', 'mirror'),
  noun('שמיכ(?:ה|ות|ת)|כיסוי|מצעים|מצע|סדין', 'blanket', 'bedding', 'duvet', 'quilt', 'bed sheet', 'throw'),
  noun('פוף|פופים', 'pouf', 'ottoman', 'bean bag'),
  noun('קשת|קשתות', 'rainbow'),
  noun('צמח|צמחים|עציץ|עציצים', 'plant', 'artificial plant', 'planter'),
  noun('מתלה|מתלים|וו|ווים|קולב|קולבים', 'hook', 'hanger', 'rack'),
  noun('ארגז|ארגזים|קופס(?:ה|ות|ת)|אחסון', 'storage', 'box', 'organizer'),
  noun('בובה|בובות|בובת', 'plush', 'doll', 'stuffed'),
  noun('כילה|כילת|אפריון', 'canopy', 'bed canopy'),
  noun('שעון|שעונים', 'clock'),
  noun('שרשרת|דגלונים|גרלנדה', 'garland', 'bunting', 'banner'),
  noun('מובייל', 'mobile'),
  must('תקר(?:ה|ת|ות)', 'ceiling', 'pendant', 'chandelier'),
  must('תלוי|תלויה|תלויים|תלויות|תלייה|תליה', 'pendant', 'hanging', 'chandelier', 'suspension', 'ceiling'),
  must('קיר|קירות', 'wall'),
  must('שולחן|שולחנית|שולחני', 'table', 'desk', 'bedside'),
  must('עמידה|רצפה|עומדת|עומד', 'floor', 'standing'),
  must('לילה', 'night', 'bedside'),
  must('בד|בדים', 'fabric', 'linen', 'cloth', 'cotton', 'textile'),
  must('ראטן|קש|נצרים', 'rattan', 'wicker', 'straw', 'woven', 'bamboo'),
  must('במבוק', 'bamboo'),
  must('עץ|עצי|מעץ', 'wood', 'wooden', 'oak', 'pine'),
  must('כותנה', 'cotton'),
  must('פשתן', 'linen', 'flax'),
  must('יוטה|חבל', 'jute', 'rope'),
  must('קטיפה', 'velvet'),
  must('צמר', 'wool', 'woolen'),
  must('נייר', 'paper'),
  must('זכוכית', 'glass'),
  must('מתכת|ברזל', 'metal', 'iron'),
  must('קרמיקה|חרס', 'ceramic', 'pottery'),
  must('מקרמה', 'macrame'),
  must('פומפון|פונפון|פונפונים|פומפונים', 'pom pom', 'pompom'),
  must('עגול|עגולה|עגולים|עגולות', 'round', 'circle'),
  must('דינוזאור|דינוזאורים', 'dinosaur', 'dino'),
  must('פרח|פרחים|פרחי|פרחוני|פרחונית', 'flower', 'floral', 'blossom', 'petal'),
  must('עלה|עלים|עלי|בוטני|בוטנית', 'leaf', 'leaves', 'botanical'),
  must('פטריה|פטרייה|פטריות', 'mushroom'),
  must('ארנב|ארנבון|ארנבים|ארנבת', 'rabbit', 'bunny'),
  must('עופר|אייל|צבי|במבי', 'deer', 'fawn'),
  must('שועל|שועלים', 'fox'),
  must('דוב|דובי|דובים|דובון', 'bear', 'teddy'),
  must('ינשוף|ינשופים', 'owl'),
  must('יער', 'forest', 'woodland'),
  must('ספארי', 'safari', 'jungle'),
  must('אריה|אריות', 'lion'),
  must('פיל|פילים', 'elephant'),
  must('ג׳ירפה|גירפה|ג\'ירפה', 'giraffe'),
  must('קפיברה', 'capybara'),
  must('ציפור|ציפורים', 'bird'),
  must('פרפר|פרפרים', 'butterfly'),
  must('לוויתן|לווייתן|לווייתנים', 'whale'),
  must('דולפין|דולפינים', 'dolphin'),
  must('צדף|צדפים', 'shell', 'seashell'),
  must('ים|ימי|ימית', 'sea', 'ocean', 'nautical', 'marine'),
  must('סירה|סירות|מפרש|מפרשית|ספינה|ספינות', 'boat', 'sailboat', 'ship'),
  must('כוכב|כוכבים', 'star', 'stars'),
  must('ירח', 'moon'),
  must('ענן|עננים', 'cloud', 'clouds'),
  must('חלל|אסטרונאוט|אסטרונאוטים', 'space', 'astronaut', 'planet', 'rocket'),
  must('מכונית|מכוניות|רכב', 'car', 'vehicle', 'race car'),
  must('מטוס|מטוסים', 'airplane', 'plane'),
  must('רכבת|רכבות', 'train'),
  must('כדורגל', 'football', 'soccer'),
  must('כדורסל', 'basketball'),
  must('בלרינה|בלט', 'ballet', 'ballerina'),
  must('פיה|פיות', 'fairy'),
  must('חד־קרן|חדקרן|חד-קרן', 'unicorn'),
  must('מפה|מפת', 'map'),
  must('לבן|לבנה|לבנים|לבנות', 'white', 'cream', 'ivory'),
  must('שמנת|קרם', 'cream', 'ivory', 'beige'),
  must('ירוק|ירוקה|ירוקים|ירוקות|ירקרק|מרווה', 'green', 'sage', 'olive'),
  must('כחול|כחולה|כחולים|תכלת', 'blue', 'navy'),
  must('ורוד|ורודה|ורודים', 'pink', 'rose', 'blush'),
  must('צהוב|צהובה', 'yellow', 'mustard'),
  must('חום|חומה', 'brown'),
  must('אפור|אפורה', 'grey', 'gray'),
  must('שחור|שחורה', 'black'),
  must('בז׳|בז\'|בז', 'beige', 'cream', 'khaki'),
  soft('בוהו', 'boho', 'bohemian'),
  soft('וינטג׳|וינטג\'|וינטאג׳|רטרו', 'vintage', 'retro'),
  soft('נורדי|נורדית|סקנדינבי|סקנדינבית', 'nordic', 'scandinavian'),
  soft('כפרי|כפרית', 'country', 'farmhouse', 'rustic'),
  soft('מודרני|מודרנית', 'modern'),
  soft('טבעי|טבעית|טבעיים', 'natural'),
  soft('ילד|ילדה|ילדים|ילדות|תינוק|תינוקת|תינוקות|חדר|לחדר|חדרי|נוער', 'kids', 'nursery', 'children', 'baby'),
]
// Words that carry no search meaning on their own.
const FILLER = /^(של|עם|בצבע|צבע|בסגנון|סגנון|גוון|בגוון|או|גם|את|לי|מחפשת|אני|צריכה|יפה|יפים|יפות|קטן|קטנה|גדול|גדולה|זוג|סט|חבילת|מיני|דקורטיבי|דקורטיבית|ל|ה|ב|מ|ו|[א-ת]?־|·|\d+.*)$/
const ENGLISH_NOUNS = VOCAB.filter((v) => v.noun).flatMap((v) => v.en)
// Off-topic product families that best-seller sorting brings in; dropped unless the query asks for them.
const OFF_TOPIC = /\b(keychain|keyring|switch cover|switch sticker|phone charm|bicycle|bike|cycling|motorcycle|car|auto|nail|manicure|necklace|earrings?|bracelet|jewelry|dress|shirt|skirt|shoes?|swimsuit|aquarium light|led strip|flashlight|headlamp|mold|mould|beads|sewing pattern|eyelash|phone|iphone|case|cable|charger|fishing|tattoo|wig|hair extension|dog|cat|aquarium|tool kit|drill bit)\b/i
const LAMP_NOUN = /\b(lamp|lamps|light|lights|lighting|pendant|lampshade|lampshades|chandelier|sconce)\b/i
const RAW_RATTAN = /\b(rattan|wicker)\b.*\b(roll|rolls|coil|webbing|cane|reed|rope|cord|strip|strips|sheet)\b|\b(roll|rolls|coil|webbing|cane|reed|rope|cord)\b.*\b(rattan|wicker)\b/i
export const LAMP_PARTS = /\b(prisms?|suncatchers?|sun catchers?|chandelier parts?|lamp parts?|lighting parts?|lighting accessories|pull chain|extender|crystal beads?|bead pendants?|replacement|spare parts?|craft suppl(?:y|ies)|making supplies|ornaments?|bulb only|socket only|lampshade only)\b/i

const clean = (w) => w.replace(/^["״“”'(]+|["״“”),.!?:;]+$/g, '')

/**
 * A Hebrew (or mixed) design query → English keywords, the nouns a result must carry, and the qualifiers
 * (material, hanging / wall, motif, colour) it should carry. `extra` holds words translated by the AI: { he: [en, …] }.
 */
export function translateQuery(query, extra = {}) {
  const words = String(query || '').trim().split(/[\s,·/]+/).map(clean).filter(Boolean)
  const en = []
  const nouns = []
  const required = []
  const requiredHe = []
  const unknown = []
  for (const w of words) {
    if (/^[a-z0-9-]+$/i.test(w)) {
      const low = w.toLowerCase()
      en.push(low)
      const known = VOCAB.find((v) => v.en.includes(low))
      if (ENGLISH_NOUNS.includes(low)) nouns.push(VOCAB.find((v) => v.noun && v.en.includes(low)).en)
      else if (!known?.soft && /[a-z]{3}/.test(low)) {
        required.push(known?.en || [low])
        requiredHe.push(low)
      }
      continue
    }
    const added = extra[w]?.filter?.((x) => typeof x === 'string' && x.trim())
    const hit = VOCAB.find((v) => v.he.test(w)) || (added?.length ? { en: added.map((x) => x.toLowerCase().trim()) } : null)
    if (!hit) {
      if (!FILLER.test(w)) unknown.push(w)
      continue
    }
    // "מנורת פרחים": a second noun describes the first one, so the result carries both.
    en.push(hit.en[0])
    if (hit.noun) nouns.push(hit.en)
    else if (!hit.soft) {
      required.push(hit.en)
      requiredHe.push(w)
    }
  }
  // "ceiling lamp" reads better than "lamp ceiling" for the search engine.
  const keywords = [...en.filter((w) => !ENGLISH_NOUNS.includes(w) || (w === 'pendant' && nouns.length)), ...en.filter((w) => ENGLISH_NOUNS.includes(w) && !(w === 'pendant' && nouns.length))]
  return { keywords: [...new Set(keywords)].join(' '), nouns, required, requiredHe, unknown }
}

/** Other ways sellers write the same thing ("linen chandelier"), so one narrow wording does not hide the real results. */
export function searchPhrases(t, max = 3) {
  const out = [t.keywords]
  const noun = t.nouns[0]?.[0] || ''
  for (let i = 1; i < 4 && out.length < max; i += 1) {
    if (!t.required.some((g) => g[i])) break
    out.push([...new Set([...t.required.map((g) => g[i] || g[0]), noun].filter(Boolean))].join(' '))
  }
  return [...new Set(out.filter(Boolean))]
}

/** Relaxed phrases dropping one qualifier at a time, used only when full-match searches returned nothing. */
export function relaxedPhrases(t, max = 2) {
  if (!t.required || t.required.length < 2) return []
  const noun = t.nouns[0]?.[0] || ''
  const out = []
  for (let drop = t.required.length - 1; drop >= 0 && out.length < max; drop -= 1) {
    const kept = t.required.filter((_, i) => i !== drop).map((g) => g[0])
    const phrase = [...new Set([...kept, noun].filter(Boolean))].join(' ')
    if (phrase && phrase !== t.keywords) out.push(phrase)
  }
  return [...new Set(out)]
}

const bounded = (w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
/** How one title answers the query: does it carry the product itself, and which qualifiers are missing. */
export function matchTitle(title, t) {
  const text = String(title || '').toLowerCase()
  const has = (w) => bounded(w).test(text)
  const asksLamp = t.nouns.some((g) => g.includes('lamp'))
  const rawMaterial = asksLamp && RAW_RATTAN.test(text) && !LAMP_NOUN.test(text)
  const lampPart = asksLamp && LAMP_PARTS.test(text) && !LAMP_PARTS.test(String(t.keywords || ''))
  const nounOk = t.nouns.every((g) => g.some(has)) && !rawMaterial && !lampPart
  const missingIdx = []
  t.required.forEach((g, idx) => { if (!g.some(has)) missingIdx.push(idx) })
  const missing = missingIdx.map((idx) => t.required[idx][0])
  const missingHe = missingIdx.map((idx) => t.requiredHe?.[idx] || t.required[idx][0])
  const score = t.keywords.split(' ').filter(Boolean).filter(has).length + (t.required.length - missing.length) * 2
  return { nounOk, missing, missingHe, score }
}
export const isOffTopic = (title, query = '') => OFF_TOPIC.test(String(title || '').replace(/\b(race|racing) car\b|\bcar (rug|print|poster|lamp|wall)\b/gi, '')) && !OFF_TOPIC.test(String(query || ''))

/**
 * Keep relevant results, best match first (then sales). Every qualifier is required; only when nothing carries all of
 * them are results that miss a single one shown, each marked with `partial` so nobody is told it is a full match.
 */
export function rankResults(products, query, translated = translateQuery(query)) {
  const t = translated
  if (!t.keywords) return []
  const scored = products
    .map((p) => ({ p, ...matchTitle(p.title, t) }))
    .filter((x) => x.nounOk && x.score > 0 && !isOffTopic(x.p.title, t.keywords))
  scored.sort((a, b) => a.missing.length - b.missing.length || b.score - a.score || (Number(b.p.purchases) || 0) - (Number(a.p.purchases) || 0))
  const full = scored.filter((x) => !x.missing.length)
  if (full.length) return full.map((x) => x.p)
  return scored.filter((x) => x.missing.length === 1 && t.required.length > 1).map((x) => ({ ...x.p, partial: x.missing, partialHe: x.missingHe }))
}
