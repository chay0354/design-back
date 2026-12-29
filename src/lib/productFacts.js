// Only structured supplier values. Never infer measurements, ratings or stock.
const string = (v) => typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0,1200) : ''
const asArray = v => Array.isArray(v) ? v : v ? [v] : []
function nodes(v) {
  if (!v || typeof v !== 'object') return []
  return Array.isArray(v) ? v.flatMap(nodes) : [v,...nodes(v['@graph']),...nodes(v.mainEntity)]
}
// Electrical specification exactly as the supplier lists it. Suitability for Israel is never derived here: the studio confirms it.
export function lightingSpec(pairs) {
  const out={}
  for (const [rawName,rawValue] of pairs) {
    const name=string(rawName).toLowerCase(), value=string(rawValue).slice(0,80)
    if(!value)continue
    if(/^(rated |input |working )?voltage( range)?$|^מתח$/.test(name)&&/\d/.test(value))out.voltage||=value
    else if(/^(rated |working )?frequency$|^תדר$/.test(name)&&/\d/.test(value))out.frequency||=value
    else if(/^(base type|bulb base( type)?|lamp base|holder type|lamp holder|socket type|plug type|plugs type|power source|סוג (בית מנורה|תושבת|חיבור|תקע))$/.test(name))out.connector=[out.connector,value].filter(Boolean).join(', ').slice(0,120)
    else if(/^(colou?r temperature|light temperature|emitting colou?r|טמפרטורת (צבע|אור))$/.test(name))out.colorTemp||=value
  }
  return out
}
export function extractProductFacts(html, url) {
  const records=[]
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { records.push(...nodes(JSON.parse(match[1]))) } catch { /* invalid supplier data */ }
  }
  const product = records.find(v=>asArray(v['@type']).some(t=>/(^|\/)Product$/.test(t))) || {}
  const offers=asArray(product.offers)
  const exact=offers.length===1 && !asArray(offers[0]['@type']).some(t=>String(t).endsWith('AggregateOffer')) ? offers[0] : {}
  const rating=product.aggregateRating || {}
  const cm = (v) => {
    if(!v || typeof v!=='object')return ''
    const unit=String(v.unitCode || v.unitText || '').toLowerCase()
    const n=Number(v.value)
    if(!Number.isFinite(n)||n<=0)return ''
    if(['cmt','cm','centimeter','centimetre'].includes(unit))return String(n)
    if(['mmt','mm'].includes(unit))return String(n/10)
    if(['mtr','m'].includes(unit))return String(n*100)
    return ''
  }
  const facts={
    originalTitle:string(product.name),
    code:string(product.sku || product.mpn),
    material:string(product.material),
    width:cm(product.width),height:cm(product.height),depth:cm(product.depth),
    productRating: Number(rating.bestRating || 5)===5 ? string(rating.ratingValue) : '',
    reviews:string(rating.reviewCount || rating.ratingCount),
    currency:string(exact.priceCurrency),
    availability: /OutOfStock|SoldOut|Discontinued/i.test(exact.availability || '') ? 'out' : /InStock/i.test(exact.availability || '') ? 'in' : '',
    source:url, checkedAt:new Date().toISOString(),
  }
  for (const prop of asArray(product.additionalProperty)) {
    const name=String(prop.name || '').toLowerCase()
    const v=string(prop.value)
    if(!v)continue
    if(/^(diameter|קוטר)$/.test(name)) facts.diameter=cm(prop)
    if(/^(pack quantity|quantity per pack|כמות באריזה)$/.test(name))facts.pack=v
    if(/^(material|חומר)$/.test(name))facts.material=v
  }
  Object.assign(facts, lightingSpec(asArray(product.additionalProperty).map(p=>[p.name, p.value])))
  const image=asArray(product.image).map(v=>typeof v==='object'?v.url:v).find(v=>typeof v==='string'&&/^https?:\/\//i.test(v)) || ''
  return {facts, title:string(product.name), image, price:string(exact.price), currency:string(exact.priceCurrency), available:facts.availability==='out'?false:facts.availability==='in'?true:null}
}
