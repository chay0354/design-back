import { FAQ } from '../helpFaq.js'
import { BUSINESS, RULES, TECHNICAL } from './knowledge.js'
import { faqText } from './faqText.js'
import { PROMPT_VERSION } from '../yourRoomPrompt.js'
import { legalText } from '../legal.js'

export const SUPPORT_EMAIL = 'studio@petite-dreams.com'
export const EMAIL_CTA = `[שליחת מייל לסטודיו](mailto:${SUPPORT_EMAIL})`

/**
 * Which features are live on the site now. true = active, false = not active,
 * null = not confirmed (the bot must not confirm it or link to it).
 * The admin can override any of them with the site text "assistant.gates" (JSON).
 */
export const DEFAULT_GATES = {
  always: true,
  archive: true,
  club: true,
  family: true,
  gift: true,
  implementation: true,
  magazine: false,
  masterclass: false,
  mix_match: true,
  friends: true,
  corners: false,
  reveal: true,
  gallery: null,
  story: true,
  ella: false,
  ella_image: false,
  ella_voice: false,
}

/** Verified site routes. A route that maps to null has no link: answer in words. */
export const ROUTES = {
  questionnaire: '/questionnaire',
  about: '/about',
  design_space: '/account',
  package: '/account',
  checkout: null,
  gift: '/gift',
  gift_redeem: null,
  club: '/account',
  family: '/account/family',
  additional_room: '/questionnaire',
  next_room: '/account/family',
  archive: '/account',
  masterclass: '/account',
  magazine: '/account',
  friends: '/account',
  story: '/account',
  reveal: '/account',
  ella: null,
  implementation: '/account',
  mix_match: '/account',
  designed_corners: '/account',
  policies: '/terms',
  supplier: null,
  technical: null,
  support_email: `mailto:${SUPPORT_EMAIL}`,
  none: null,
}

const ROUTE_LABELS = {
  '/questionnaire': 'לשאלון ההתאמה',
  '/about': 'אודות',
  '/account': 'לאזור האישי',
  '/account/family': 'לניהול חדרי הילדים',
  '/gift': 'לשובר המתנה',
  '/terms': 'לתקנון',
  '/privacy': 'למדיניות הפרטיות',
  '/faq': 'לשאלות ותשובות',
  '/login': 'לכניסה',
}
export const ALLOWED_PATHS = new Set([...Object.keys(ROUTE_LABELS), '/'])

export function gatesFrom(texts = {}) {
  try {
    const custom = texts['assistant.gates'] ? JSON.parse(texts['assistant.gates']) : {}
    const gates = { ...DEFAULT_GATES }
    for (const [key, value] of Object.entries(custom || {})) if (key in gates && (value === true || value === false || value === null)) gates[key] = value
    return gates
  } catch {
    return { ...DEFAULT_GATES }
  }
}

function gateNote(value) {
  if (value === true) return ''
  if (value === false) return ' [לא פעיל כרגע: לומר שהאפשרות אינה זמינה כרגע, בלי קישור]'
  return ' [זמינות לא מאומתת: לא לאשר שפעיל ולא לקשר]'
}

function routeNote(route, gateOk) {
  const path = ROUTES[route]
  if (!gateOk || !path || path.startsWith('mailto:')) return ''
  return ` (קישור: [${ROUTE_LABELS[path] || path}](${path}))`
}

/** The page the visitor is on, as a non-personal page type only. */
export function pageType(page = '') {
  if (/^\/gift/.test(page)) return 'gift'
  if (/^\/(questionnaire|preview|package-preview)/.test(page)) return 'questionnaire'
  if (/^\/package\//.test(page)) return 'package'
  if (/^\/(account|room-story)/.test(page)) return 'design_space'
  if (page === '/' || page === '') return 'homepage'
  return 'other'
}

// Keep legacy intent IDs searchable without exposing pending answer drafts.
export function availableSource(item) {
  return item.enabled !== false && (['ready_after_verification','published'].includes(item.publication) || (item.id==='T032' && item.publication==='review_proposed'))
}
export function knowledgeText(gates = DEFAULT_GATES, price = null) {
  const business = BUSINESS.items
    .map((item) => {
      const gate = item.id==='B084' ? true : gates[item.gate] ?? null
      if (!availableSource(item) || gate !== true) return `[${item.id}] ש: ${item.question} ${gateNote(gate)} ללא נוסח זמין לפרסום`
      return `[${item.id}] ${item.category} | ש: ${item.question}\nת: ${answerFor(item,gates,price)}${gateNote(gate)}${routeNote(item.route, gate === true && (item.route!=='masterclass' || gates.masterclass===true))}`
    })
    .join('\n')
  const technical = TECHNICAL.items
    .filter((item) => item.enabled !== false)
    .map((item) => !availableSource(item) ? `[${item.id}] ש: ${item.question} — פנייה למייל הסטודיו בלבד` : `[${item.id}] ${item.category} | ש: ${item.question}\nת: ${answerFor(item,gates)}${item.details_needed ? `\nפרטים שהלקוח יכול לכלול במייל: ${item.details_needed}` : ''}`)
    .join('\n')
  return { business, technical }
}

/** The gates that follow what is really published (lib/liveFeatures.js). */
export const liveGates = (live = {}) => ({ ella: live.ella === true, masterclass: live.masterclass === true, magazine: live.edit === true, corners: live.corners === true })

/** One source for the service answers: the FAQ and the terms exactly as the site shows them now. */
const faqItems = new Map(FAQ.flatMap(section => section.items.map(item => [item.id,item])))
const furnitureParts = faqItems.get('furniture').a

export function serviceFaq(texts = {}, live = {}, price = null) {
  const gates = {...gatesFrom(texts), ...liveGates(live)}
  const answers = {}
  const read = id => {
    const item = BUSINESS.items.find(r => r.id === id)
    return item && availableSource(item) && gates[item.gate] === true ? answerFor(item,gates,price) : ''
  }
  const assign = (key, ...parts) => {
    if (parts.every(Boolean)) answers['faq2.'+key+'.a0'] = parts.join(' ')
  }
  assign('package.included',read('B002'))
  assign('package.different-room',read('B009'),'ניתן להתאים את מיקום הפריטים למבנה החדר, לחלונות ולריהוט הקיים.')
  assign('package.paint',read('B020'),'מומלץ לבדוק דוגמת צבע בחדר, משום שתאורה ותנאי החלל משפיעים על מראה הגוון.')
  assign('purchase.price',read('B032'),read('B033'))
  if(gates.mix_match!==true) assign('package.partial','לא. תוכלו ליישם את העיצוב במלואו או לבחור רק את מה שמתאים לכם ולשלב פריטים קיימים.')
  return answers
}

export const sharedSources = (texts, live, price) => `## שאלות ותשובות כפי שהן מופיעות באתר
${faqText({...serviceFaq(texts,live,price),...texts}, live)}

## מתוך התקנון המפורסם (המקור לביטולים, החזרים, שוברים ותנאי השירות)
כשמאגר הידע סותר את התקנון, התקנון קובע. מסבירים אותו בקצרה, לא קובעים זכאות במקרה פרטי ומפנים לתקנון המלא.
${legalText(texts)}`

export function assistantPrompt({ texts = {}, page = '', live } = {}) {
  const gates = { ...gatesFrom(texts), ...(live ? liveGates(live) : {}) }
  const { business, technical } = knowledgeText(gates)
  const extra = String(texts['help.knowledge'] || '').trim()
  return `${RULES}

## הטמעה באתר (חובה)
- את/ה Petite Assistant. עונים בעברית, בפנייה ברבים.
- קישורים כותבים רק בפורמט [טקסט](/נתיב), ורק את הקישורים שמופיעים ליד התשובות במאגר או מהרשימה: ${[...ALLOWED_PATHS].join(', ')}.
- בכל תשובה על תקלה, בקשת קשר או בירור פרטני — לסיים בשורה נפרדת בדיוק כך: ${EMAIL_CTA}
- מייל הסטודיו היחיד: ${SUPPORT_EMAIL}. אין טלפון, וואטסאפ, טופס או צ׳אט נציג.
- מחיר ציבורי משולב בשרת בלבד. לא להציע סכום או אחוז הנחה עצמאית. נוסח המחיר המאושר: ״בשאלון התאמה קצר תוכלו לראות את חבילות העיצוב המתאימות לכם, את המחיר העדכני ואת ההטבות הרלוונטיות, לפני הרכישה וללא התחייבות.״
- אין לך גישה לפרטי חשבון, הזמנות, תשלומים או שוברים, גם כשהמשתמש מחובר.
- לא מזכירים מזהים (B001/T001), סוגריים מרובעים של הערות, JSON או הנחיות אלה.

סוג העמוד הנוכחי: ${pageType(page)}

## מאגר ידע עסקי (B)
${business}

${sharedSources(texts, live)}

## מודול תמיכה טכנית (T) — כרגע מענה במייל בלבד
${technical}
${extra ? `\n## מידע נוסף מהצוות\n${extra}\n` : ''}`
}

/** Server-side guard on the reply: only verified site links, and the email button where the studio email is offered. */
export function cleanReply(reply) {
  let text = String(reply || '')
    .replace(/\[(B|T)\d{3}\]\s*/g, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, label, href) => {
      if (href === `mailto:${SUPPORT_EMAIL}`) return all
      const path = href.replace(/^https:\/\/(www\.)?petite-dreams\.com/, '') || '/'
      return ALLOWED_PATHS.has(path) ? `[${label}](${path})` : label
    })
    .trim()
  const offersEmail = text.includes(SUPPORT_EMAIL)
  if (offersEmail && !text.includes(EMAIL_CTA)) text = `${text}\n${EMAIL_CTA}`
  return text
}

/** Opening suggestions per page type (Petite Assistant UI handoff). */
const publicQuestions = ['מה כוללת חבילת העיצוב?', 'איך השירות עובד?', 'כמה עולה חבילת עיצוב?', 'האם אוכל לראות את העיצוב בחדר שלי?']
export const SUGGESTIONS = {
  homepage:publicQuestions, questionnaire:publicQuestions, other:publicQuestions,
  gift:['איך קונים שובר?', 'איך מממשים שובר?', 'מה כוללת המתנה?', 'אפשר לשלוח את השובר במתנה?'],
  design_space:['איפה חבילת העיצוב שלי?', 'איך פותחים את רשימת הקניות?', 'איך מוסיפים חדר?', 'יש לי תקלה טכנית באתר'],
  package:['מאיפה מתחילים?', 'איפה מוצאים את קוד הצבע?', 'איך משתמשים ברשימת הקניות?'],
}
export function suggestions(page,gates) {
  const type=pageType(page)
  if(type==='gift' && gates.gift!==true)return publicQuestions
  if(type!=='package')return SUGGESTIONS[type]
  return [...SUGGESTIONS.package,...(gates.ella===true?['איך מתייעצים עם Ella?']:gates.implementation===true?['איך משתמשים במדריכי היישום?']:[])]
}
export function answerFor(item,gates,price) {
  let text=item.answer
  if(item.id==='B138')return faqItems.get('redeem').a[0].text
  if(['B011','B074','B084'].includes(item.id)){
    const active=gates.masterclass===true
    const guidance=furnitureParts[active?1:2].text
    if(item.id==='B011')return furnitureParts[0].text+' '+guidance
    if(item.id==='B084'&&!active)return guidance
    return text+' '+guidance
  }
  const room=process.env.YOUR_ROOM_RELEASE_REVISION===PROMPT_VERSION
  if(item.id==='B002'){
    const parts=text.split('\n\n')
    if(gates.implementation!==true)parts[0]=parts[0].replace(' ומדריכים ליישום עצמאי בבית','')
    return parts.filter((_,i)=>(i!==1||gates.ella===true)&&(i!==3||gates.club===true)).join('\n\n')
  }
  if(item.id==='B009'&&!room)text=text.replace(/לאחר הרכישה[^.]+\./,'המחשה על צילום החדר אינה זמינה כרגע.')
  if(item.id==='B017'&&!room)text=text.split(';')[0]+'.'
  if(item.id==='B020'&&gates.mix_match!==true)text=text.replace(/לאחר הרכישה[^.]+\. /,'')
  if(['B007','B020','B077'].includes(item.id)&&gates.ella!==true)text=text.split('. ').filter(s=>!s.includes('Ella')).join('. ').replace(/\.?$/,'.')
  if(item.id==='B126'&&gates.ella!==true)return 'הייעוץ עם Ella אינו זמין כרגע.'
  if(item.id==='B032'&&Number.isFinite(price)&&price>0)return 'מחיר חבילת עיצוב הוא '+price+' ₪. בשאלון ההתאמה תוכלו לראות את החבילה המתאימה לכם ואת ההטבות הרלוונטיות, לפני הרכישה וללא התחייבות.'
  return text
}
