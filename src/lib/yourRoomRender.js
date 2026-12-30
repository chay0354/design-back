import {randomUUID} from 'node:crypto'
import {getSetting,mutateSetting} from './settings.js'
import {observe,normalizeGap} from './ella/improvement.js'
import {PROMPT_VERSION} from './yourRoomPrompt.js'
import sharp from 'sharp'
import { HttpError } from './http.js'
import { generateWithFallback } from './geminiModels.js'
import { copiedPackageRoom, fetchProductImage, normalizeImage } from './roomVisualizer.js'
import { changePrompt, checkPrompt, firstPrompt } from './yourRoomPrompt.js'

/** The function itself stops at 120 seconds; the picture, its check and the upload fit under this. */
const BUDGET_MS = 106 * 1000
const CHECK_MS = 14 * 1000
const MAX_FIXED_IMAGES = 24
const RATIOS = { '1:1': 1, '5:4': 5 / 4, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9, '4:5': 4 / 5, '3:4': 3 / 4, '2:3': 2 / 3, '9:16': 9 / 16 }

export const nearestRatio = (width, height) =>
  Object.entries(RATIOS).sort((a, b) => Math.abs(Math.log(a[1] / (width / height))) - Math.abs(Math.log(b[1] / (width / height))))[0][0]

const bytes = (image) => Buffer.from(image.data, 'base64')
const FAILED = 'לא הצלחנו ליצור את ההדמיה. התמונה והבחירות שלכם נשמרו, אפשר לנסות שוב.'
export const REJECTED = 'ההדמיה שהתקבלה לא שמרה על החדר כמו שהוא, ולכן לא הצגנו אותה. התמונה והבחירות נשמרו, אפשר לנסות שוב.'

/** A product picture that cannot be loaded: a chosen item stops the job (never a guess); a fixed one is only described in words. */
async function references(items, required) {
  const out = await Promise.all(items.map(async (item) => {
    try {
      const image = await fetchProductImage(item.image)
      return { item, image: await normalizeImage(bytes(image), 'תמונת המוצר', 768) }
    } catch (err) {
      if (required) throw Object.assign(new HttpError(502, `לא הצלחנו לטעון את התמונה של ״${item.name}״. הבחירות נשמרו, אפשר לנסות שוב בעוד כמה דקות.`),{metric:'reference'})
      console.warn('your-room: fixed item without a picture', err?.message)
      return null
    }
  }))
  return out.filter(Boolean)
}

async function paint(parts, ratio, timeoutMs) {
  const { json, model } = await generateWithFallback(
    'image',
    { contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: ratio } } },
    { privateContext:true, timeoutMs, timeoutMessage: 'ההדמיה לקחה יותר מדי זמן. התמונה והבחירות נשמרו, אפשר לנסות שוב.', errorMessage: FAILED },
  )
  const image = (json.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data)?.inlineData
  if (!image) {
    console.error('your-room: no image', json.candidates?.[0]?.finishReason)
    throw new HttpError(502, FAILED)
  }
  return { model, mimeType: image.mimeType || 'image/png', buffer: Buffer.from(image.data, 'base64') }
}

/** '' when the picture may be shown; otherwise why not. */
async function reject({ output, photo, hero, previous, room, ages, changed, ratio, timeoutMs, manifest, refs }) {
  const { width, height } = await sharp(output.buffer).metadata()
  if (Math.abs(Math.log(width / height / RATIOS[ratio])) > 0.15) return 'frame'
  if (hero && !changed) {
    const verdict = await copiedPackageRoom({ output, packageImage: hero, roomImage: photo }).catch(() => ({ copied: true }))
    if (verdict.copied) return 'copied the package room'
  }
  const shown = await normalizeImage(output.buffer, 'ההדמיה', 1024)
  const { json } = await generateWithFallback(
    'text',
    {
      contents: [{ role: 'user', parts: [{ text: checkPrompt({ room, ages, changed, manifest, refs:refs.map(x=>x.item.name) }) }, { inlineData: photo }, { inlineData: shown }, ...(changed && previous ? [{ inlineData: previous }] : []), ...refs.flatMap(x=>[{text:`Product reference: ${x.item.name}`},{inlineData:x.image}])] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' },
    },
    { privateContext:true, timeoutMs },
  )
  let answer
  try { answer = JSON.parse((json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').replace(/^```json|```$/g, '')) } catch { throw Object.assign(new HttpError(502, FAILED),{metric:'invalidQA'}) }
  const failed = ['sameRoom', 'openingsKept', 'furnitureOk', 'photoreal', 'onlyRequestedChanges','bedsOk','productFidelity','wallOk','noObviousRisk','physicalPlausibility'].filter((k) => answer?.[k] !== true)
  return failed.length ? failed.join(', ') : ''
}

/**
 * One visualization: the first picture of a room, or (changed) an edit of the last one with only the changed groups.
 * Checked before it is returned; one more try when there is time, otherwise an honest failure.
 */
async function trackedRender(work) {
  const rejected=[]
  try {
    return await work(rejected)
  } catch(err) {
    if(!err?.details?.rejected)rejected.push(err.metric || 'provider')
    throw err
  } finally {
    if(rejected.length) {
      try {
        if((await getSetting('ella'))?.improvement===true){
          const event=randomUUID()
          const gap=normalizeGap({topic_key:'render_quality',reason_code:'RENDER_QA_FAILURE'},[],{operational:true})
          await mutateSetting('ella_improvement',s=>observe(s,{event,version:PROMPT_VERSION,gap,rejected}))
        }
      } catch { /* Analytics cannot prevent delivery or expose private inputs. */ }
    }
  }
}
export const renderRoom = input => trackedRender(rejected=>renderChecked(input,rejected))
async function renderChecked({ manifest, room, ages, photo, hero, previous, changed, assessment, previousManifest },rejected) {
  const started = Date.now()
  const left = () => BUDGET_MS - (Date.now() - started)
  const { width, height } = await sharp(bytes(photo)).metadata()
  const ratio = nearestRatio(width, height)
  const edit = Boolean(changed?.length && previous)
  const wanted = manifest.chosen
  if(manifest.fixed.filter(f=>/^https?:\/\//.test(f.image)).length>MAX_FIXED_IMAGES)throw Object.assign(new HttpError(422,'קיימים יותר פריטי ייחוס מכפי שניתן לבדוק בהדמיה אחת. נדרשת בדיקת סטודיו.'),{metric:'manifest'})
  const oldItems=edit&&previousManifest?previousManifest.chosen.filter(c=>changed.some(g=>g.key===c.key)):[]
  const [chosen, fixed, oldRefs] = await Promise.all([references(wanted, true), references(manifest.fixed.filter((f) => /^https?:\/\//.test(f.image)).slice(0, MAX_FIXED_IMAGES), true),references(oldItems,true)])
  const parts = [
    { text: edit ? changePrompt({ manifest, changed }) : firstPrompt({ manifest, room, ages, assessment }) },
    { text: 'original_room_photo:' }, { inlineData: photo },
    ...(edit ? [{ text: 'last accepted personal visualization:' }, { inlineData: previous }] : []),
    ...(!edit && hero ? [{ text: 'Package reference picture. A source for the styling, wall treatment and composition only. It is a different room: never copy its architecture, camera or furniture. The chosen options below replace what it shows.' }, { inlineData: hero }] : []),
    ...oldRefs.flatMap(({item,image})=>[{text:`Previous option reference (replace only): ${item.name}`},{inlineData:image}]),
    ...[...chosen, ...fixed].flatMap(({ item, image }) => [{ text: `Reference for: ${item.name}` }, { inlineData: image }]),
  ]
  if(assessment?.status==='APPROX_VISUAL_ONLY' && room.profile.scenario!=='existing') {
    const {json}=await generateWithFallback('text',{contents:[{role:'user',parts:[{text:'Preflight only, never infer measurements. Is the visible scene sufficient to illustrate the requested changes without apparent safety risk or invented geometry? Return JSON {"adequate":boolean,"noObviousRisk":boolean}. Input: '+JSON.stringify({profile:room.profile,beds:assessment.beds})},{inlineData:photo}]}],generationConfig:{temperature:0,responseMimeType:'application/json'}},{privateContext:true,timeoutMs:12000})
    let v;try{v=JSON.parse((json.candidates?.[0]?.content?.parts||[]).map(p=>p.text||'').join(''))}catch{}
    if(v?.adequate!==true||v?.noObviousRisk!==true)throw Object.assign(new HttpError(422,'לא ניתן להמחיש את ההעמדה בבטחה מהתמונה הזו. נסו צילום ברור יותר או שמרו את ההעמדה הקיימת.'),{metric:'preflight'})
  }
  let why = ''
  for (let attempt = 0; attempt < Math.min(2,Math.max(1,Number(process.env.YOUR_ROOM_MAX_ATTEMPTS)||1)); attempt++) {
    const timeoutMs = Math.min(72*1000,left()-CHECK_MS)
    if (timeoutMs < 30 * 1000) break
    const output = await paint(attempt ? [...parts, { text: `The previous attempt was rejected (${why}). Keep the original room, its openings and its furniture rules exactly.` }] : parts, ratio, timeoutMs)
    why = await reject({ output, photo, hero, previous, room, ages, changed: edit ? changed : null, ratio, manifest, refs:[...chosen,...fixed,...oldRefs.map(x=>({...x,item:{...x.item,name:'Previous option: '+x.item.name}}))], timeoutMs: Math.max(5000, Math.min(CHECK_MS, left())) })
    if (!why) return { ...output, edit, qa: true }
    rejected.push(why)
  }
  throw new HttpError(502, REJECTED, { rejected: true })
}

export const checkTryOn = input => trackedRender(rejected=>checkTryOnResult(input,rejected))
async function checkTryOnResult({output,photo,room,ages,products,wallColor},rejected) {
  const {width,height} = await sharp(bytes(photo)).metadata()
  const refs = products.map(({name,image})=>({item:{name},image}))
  const manifest = {chosen:refs.map(r=>r.item),wall:wallColor || 'unchanged',preserveAllOtherItems:true}
  const why = await reject({output,photo,room,ages,refs,manifest,ratio:nearestRatio(width,height),timeoutMs:CHECK_MS})
  if (why) { rejected.push(why); throw new HttpError(502,'ההדמיה לא עברה את בדיקת האיכות ולכן לא הוצגה.',{rejected:true}) }
}
