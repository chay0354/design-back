// Recommendation queue from the actual approved/rejected products.
const categories=['מנורה','שטיח','תמונות','צבע קיר','מיטה','מדף','וילון','ריהוט','אביזרים']
export function recommendationReport(items,reviews={}){
 const products=items.filter(p=>p.kind==='product')
 const tags=p=>[p.supplier,reviews[p.id]?.category,...String(reviews[p.id]?.tags||'').split(',')].map(x=>String(x||'').trim()).filter(Boolean)
 const weights=new Map()
 for(const p of products){
  const status=reviews[p.id]?.status
  for(const tag of tags(p))weights.set(tag,(weights.get(tag)||0)+(status==='approved'?1:status==='rejected'?-1:0))
 }
 const score=p=>tags(p).reduce((n,t)=>n+(weights.get(t)||0),0)
 return {at:new Date().toISOString(),candidateIds:products.filter(p=>!reviews[p.id]||['pending','maybe'].includes(reviews[p.id].status)).sort((a,b)=>score(b)-score(a)).slice(0,30).map(p=>p.id),counts:categories.map(category=>({category,approved:products.filter(p=>reviews[p.id]?.category===category&&reviews[p.id]?.status==='approved').length})),missingPrices:products.filter(p=>!p.price).length,missingImages:products.filter(p=>!p.image).length,products:products.length}
}
