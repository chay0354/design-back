// Mirrors Builder DR-16 validation; no network or inferred specifications.
export const isLighting = (p) => p.category === 'מנורה'
const numbers = (value = '') => (value.match(/\d+(?:\.\d+)?/g) || []).map(Number)
/** A lamp that is not wired to mains electricity: USB, batteries or rechargeable. */
const offMains = (value = '') => /usb|סולל|נטענ|batter|rechargeable/i.test(value)
const covers = (value, target, slack) => {
  const n = numbers(value)
  if (n.includes(target)) return true
  // A list of alternatives is not a continuous range.
  return n.length === 2 && /[0-9]\s*(?:v|hz)?\s*[-–—~]\s*[0-9]/i.test(value || '') &&
    n[0] - slack <= target && n[1] + slack >= target
}

/**
 * Lighting rule (studio decision 29.12.2026): voltage, frequency, connector and suitability for Israel come from the product's
 * real specification behind the purchase link. Anything missing leaves the lamp "לבדיקה", and it is never approved by itself.
 */
export function lightingMissing(p) {
  if (!isLighting(p)) return []
  const f = p.facts || {}
  const out = []
  const kind=f.lightingKind, model=f.skuId||f.code, source=f.sourceUrl||p.url
  if(!['shade','fixed','plug','usb','bulb'].includes(kind||''))out.push('סיווג סוג התאורה')
  if(!p.supplier?.trim()||!model||f.verifiedModel!==model)out.push('ספק ודגם/וריאציה מוכחים')
  if(!/^https:\/\//.test(source||'')||f.verifiedSource!==source||!f.manufacturerEvidence?.trim()||!f.checkedAt||!Number.isFinite(Date.parse(f.checkedAt)))out.push('מקור מפרט מדויק ותאריך אימות')
  if(f.skuId && f.linkKeepsVariant !== 'yes')out.push('קישור שרכישה דרכו שומרת על הדגם שנבדק')
  if(f.checkedAt && Date.parse(f.checkedAt)>Date.now()+86400000)out.push('תאריך האימות נמצא בעתיד')
  if(f.marketDelivery!=='verified_match')out.push('משלוח מאומת לישראל')
  if(f.marketRequirements!=='verified_match'||!f.requirementsEvidence?.trim())out.push('דרישות שוק ויבוא מאומתות')
  if(f.childUse!=='verified_match')out.push('שימוש בחדר ילדים לפי המפרט')
  if(kind==='shade'){
    if(!f.fitting?.trim())out.push('התאמה מכאנית ותושבת לפי היצרן')
    return out
  }
  if (!f.connector?.trim()) out.push('סוג חיבור')
  if (!numbers(f.voltage).length) out.push('מתח')
  else if (!offMains(f.connector) && !covers(f.voltage, 230, 0)) out.push('מתח שאינו מתאים לישראל (230V)')
  if (!offMains(f.connector)) {
    if (!numbers(f.frequency).length) out.push('תדר')
    else if (!covers(f.frequency, 50, 0)) out.push('תדר שאינו מתאים לישראל (50Hz)')
  }
  if(!f.powerSupply?.trim())out.push('ספק כוח / דרייבר לפי המפרט')
  if(!f.earthing?.trim())out.push('חיבור, תקע, הארקה ובידוד לפי המפרט')
  if(!f.socketRating?.trim())out.push('בית נורה והספק לפי המפרט')
  if (!/^(כן|מתאים|מתאים לישראל)$/.test(f.israelFit?.trim() || '')) out.push('אישור התאמה לישראל')
  return out
}
