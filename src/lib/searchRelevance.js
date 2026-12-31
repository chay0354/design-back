// AD-05: product search relevance for the studio. AliExpress titles are English; a Hebrew query sent as-is
// returns best sellers of anything (bicycle parts, nail tools). Translate the design vocabulary, then keep only
// results whose title carries the product noun, and say honestly when nothing relevant was found.

// Hebrew design words → English search words. Nouns carry `noun: true` (a result must contain one of them).
const VOCAB = [
  { he: /^(ה|ו)?מנור(ה|ות|ת)$|^(ה|ו)?(אהיל|אהילים)$|^(ה|ו)?(גוף|גופי)$|^תאור(ה|ת)$/, en: ['lamp', 'light', 'pendant', 'lampshade', 'chandelier'], noun: true },
  { he: /^(ה|ו)?תקר(ה|ת|ות)$/, en: ['ceiling', 'pendant'] },
  { he: /^(ה|ו)?קיר$/, en: ['wall'] },
  { he: /^(ה|ו)?לילה$/, en: ['night'] },
  { he: /^(ה|ו)?שטיח(ים)?$/, en: ['rug', 'carpet', 'mat'], noun: true },
  { he: /^(ה|ו)?מדפ?(ים|י)?$|^(ה|ו)?מדף$/, en: ['shelf', 'shelves', 'rack'], noun: true },
  { he: /^(ה|ו)?וילון(ות)?$/, en: ['curtain', 'curtains', 'drape'], noun: true },
  { he: /^(ה|ו)?כרי(ת|ות)$/, en: ['cushion', 'pillow'], noun: true },
  { he: /^(ה|ו)?סלסל(ה|ת|ות)$/, en: ['basket', 'storage basket'], noun: true },
  { he: /^(ה|ו)?מסגר(ת|ות)$/, en: ['frame', 'photo frame'], noun: true },
  { he: /^(ה|ו)?(פוסטר|פוסטרים|הדפס|הדפסים|תמונ(ה|ות))$/, en: ['poster', 'print', 'wall art', 'canvas'], noun: true },
  { he: /^(ה|ו)?מדבק(ה|ות)$/, en: ['sticker', 'decal', 'wall sticker'], noun: true },
  { he: /^(ה|ו)?טפט(ים)?$/, en: ['wallpaper'], noun: true },
  { he: /^(ה|ו)?מרא(ה|ות)$/, en: ['mirror'], noun: true },
  { he: /^(ה|ו)?(שמיכ(ה|ות)|כיסוי|מצע(ים)?)$/, en: ['blanket', 'bedding', 'duvet', 'quilt'], noun: true },
  { he: /^(ה|ו)?(פוף|פופים)$/, en: ['pouf', 'ottoman'], noun: true },
  { he: /^(ה|ו)?(קשת|קשתות)$/, en: ['rainbow'], noun: true },
  { he: /^(ה|ו)?(צמח|צמחים)$/, en: ['plant', 'artificial plant'], noun: true },
  { he: /^(ה|ו)?(מתלה|מתלים|וו|ווים)$/, en: ['hook', 'hanger', 'rack'], noun: true },
  { he: /^(ה|ו)?(ארגז|קופס(ה|ות)|אחסון)$/, en: ['storage', 'box', 'organizer'], noun: true },
  { he: /^(ה|ו)?(בובה|בובות|בובת)$/, en: ['doll', 'plush'], noun: true },
  { he: /^(ה|ו)?(ראטן|קש|נצרים)$/, en: ['rattan', 'wicker', 'straw', 'woven'] },
  { he: /^(ה|ו)?בוהו$/, en: ['boho', 'bohemian'] },
  { he: /^(ה|ו)?(עץ|עצי)$/, en: ['wood', 'wooden'] },
  { he: /^(ה|ו)?(כותנה)$/, en: ['cotton'] },
  { he: /^(ה|ו)?(פשתן)$/, en: ['linen'] },
  { he: /^(ה|ו)?(יוטה)$/, en: ['jute'] },
  { he: /^(ה|ו)?(עגול(ה|ים|ות)?)$/, en: ['round'] },
  { he: /^(ה|ו)?(ילד(ים|ות)?|תינוק(ות)?|חדר)$/, en: ['kids', 'nursery'] },
  { he: /^(ה|ו)?(דינוזאור(ים)?)$/, en: ['dinosaur'] },
  { he: /^(ה|ו)?(לבן|לבנה)$/, en: ['white'] },
  { he: /^(ה|ו)?(טבעי|טבעית)$/, en: ['natural'] },
  { he: /^(ה|ו)?(ירוק|ירוקה)$/, en: ['green'] },
  { he: /^(ה|ו)?(כחול|כחולה)$/, en: ['blue'] },
  { he: /^(ה|ו)?(ורוד|ורודה)$/, en: ['pink'] },
  { he: /^(ה|ו)?(בז׳|בז'|בז)$/, en: ['beige'] },
]
const ENGLISH_NOUNS = VOCAB.filter((v) => v.noun).flatMap((v) => v.en)
// Off-topic product families that best-seller sorting brings in; dropped unless the query asks for them.
const OFF_TOPIC = /\b(bicycle|bike|cycling|motorcycle|car|auto|nail|manicure|eyelash|phone|iphone|case|cable|charger|fishing|tattoo|wig|hair extension|dog|cat|aquarium|tool kit|drill bit)\b/i
const LAMP_NOUN = /\b(lamp|lamps|light|lights|lighting|pendant|lampshade|lampshades|chandelier|sconce)\b/i
const RAW_RATTAN = /\b(rattan|wicker)\b.*\b(roll|rolls|coil|webbing|cane|reed|rope|cord|strip|strips|sheet)\b|\b(roll|rolls|coil|webbing|cane|reed|rope|cord)\b.*\b(rattan|wicker)\b/i

/** A Hebrew (or mixed) design query → English keywords + the nouns a result must carry. */
export function translateQuery(query) {
  const words = String(query || '').trim().split(/[\s,·]+/).filter(Boolean)
  const en = []
  const nouns = []
  const unknown = []
  for (const w of words) {
    if (/^[a-z0-9\-]+$/i.test(w)) {
      en.push(w.toLowerCase())
      if (ENGLISH_NOUNS.includes(w.toLowerCase())) nouns.push([w.toLowerCase()])
      continue
    }
    const hit = VOCAB.find((v) => v.he.test(w))
    if (!hit) {
      unknown.push(w)
      continue
    }
    en.push(hit.en[0])
    if (hit.noun) nouns.push(hit.en)
  }
  // "ceiling lamp" reads better than "lamp ceiling" for the search engine.
  const keywords = [...en.filter((w) => !ENGLISH_NOUNS.includes(w)), ...en.filter((w) => ENGLISH_NOUNS.includes(w))]
  return { keywords: [...new Set(keywords)].join(' '), nouns, unknown }
}

/** Keep relevant results, best match first (then sales). */
export function rankResults(products, query) {
  const { keywords, nouns } = translateQuery(query)
  const terms = keywords.split(' ').filter(Boolean)
  const asksOffTopic = OFF_TOPIC.test(String(query || ''))
  const scored = products
    .map((p) => {
      const title = String(p.title || '').toLowerCase()
      const has = (w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(title)
      const nounOk = nouns.every((group) => group.some(has))
      const asksLamp = nouns.some((group) => group.some((w) => /^(lamp|light|pendant|lampshade|chandelier)$/.test(w)))
      const rawMaterial = asksLamp && RAW_RATTAN.test(title) && !LAMP_NOUN.test(title)
      const score = terms.filter(has).length
      return { p, nounOk: nounOk && !rawMaterial, score, off: !asksOffTopic && OFF_TOPIC.test(title) }
    })
    .filter((x) => x.nounOk && !x.off && (terms.length === 0 || x.score > 0))
  scored.sort((a, b) => b.score - a.score || (Number(b.p.purchases) || 0) - (Number(a.p.purchases) || 0))
  return scored.map((x) => x.p)
}
