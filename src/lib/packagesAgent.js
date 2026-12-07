import { HttpError } from './http.js'
import { geminiConfigured } from './gemini.js'
import { generateWithFallback } from './geminiModels.js'
import { getAdmin, unwrap } from './supabaseAdmin.js'

/**
 * The admin's packages agent. It sees the whole package structure (built in the admin's browser
 * with the site's own resolution logic), the purchases and the link checks, answers questions in
 * Hebrew, and proposes changes as structured actions. Nothing changes until the admin approves an
 * action; the browser then applies it with the same functions the package editor uses.
 */

export const ACTION_TYPES = [
  'update_product',
  'add_product',
  'remove_product',
  'restore_product',
  'replace_link_everywhere',
  'copy_products',
  'set_theme_scales',
  'rename_theme',
  'check_links',
  'open_preview',
]

const clip = (value, max) => String(value ?? '').slice(0, max)

const RULES = `How the site decides which package a family gets (this is the site's real logic):
1. In the questionnaire the family picks, per room: design gender (boy / girl / unisex = "ניטרלי"), the child's age, a theme, a color preference, and a main-wall type (paint "קיר בצביעה" or decorative covering "חיפוי קיר דקורטיבי").
2. The age is turned into an age group: 0-2, 3-5 or 6-10 (age ≤2 → 0-2, ≤5 → 3-5, otherwise 6-10).
3. Gender + age group give the list of themes offered (4 per group, plus admin-added themes). Hidden themes are not offered.
4. The theme defines which color scales are offered (usually 4). The color preference text is matched to a scale by the scale's questionnaire keywords; no match → the first scale.
5. The package id is "<themeId>-<gender>-<age>-<scaleId>" (for the older boy 0-2 themes it can also be "<legacyBase>-boy-<scaleId>").
6. The products: every theme has ONE main product list in three sections (base "מוצרי בסיס", magic "משלימים את הקסם", furniture "ריהוט משלים לבחירה"). Every color scale × wall type inherits it. A version can adjust it with layers: "wall:<paint|covering>" (all scales with that wall), "scale:<scaleId>" (one scale, both walls), "variant:<scaleId>:<wall>" (one exact version). A layer can replace, remove or add products. The wall item (paint color or covering) is always first in "base", set per scale × wall.
7. Age-wide products (per age group) are added automatically to every package of that age; a theme may remove or replace them for itself.
8. "saved: no" on a theme means it has no list of its own yet: the list shown is built from older per-color packages (or is empty). Saving any change creates its own list.
9. On purchase, the package content is copied to the order (a snapshot), so later edits do not change what past buyers see.`

const SYSTEM = `You are the packages manager of "Petite Dreams" (a Hebrew kids'-room design service), working with the site owner (a designer, not a developer) inside her admin panel.
You know the entire package structure below and you can change it through actions. Answer in clear, warm, short Hebrew. Be concrete: name themes, color scales, wall types and products exactly as they appear in the data. When you list problems, prioritise what customers see (empty or thin packages in themes offered in the questionnaire, broken links in packages that were bought).

${RULES}

Actions you can propose (the admin approves each one before it runs). Use exact ids from the data (theme keys like "girl:3-5:unicorn-rainbow", product ids like "m1abc", scale ids like "soft-pinks"):
- {"type":"update_product","theme":"<key>","productId":"<id>","changes":{"name"?:..,"link"?:..,"image"?:..,"notes"?:..,"hidden"?:true|false}}  — edits a product wherever it lives (main list, a layer, or a wall item "wall:<scaleId>:<wall>").
- {"type":"add_product","theme":"<key>","section":"base"|"magic"|"furniture","item":{"name":..,"link":..,"image"?:..,"notes"?:..},"scaleId"?:..,"wall"?:"paint"|"covering"}  — without scaleId/wall it goes to the main list (all versions); with both, only to that version.
- {"type":"remove_product","theme":"<key>","productId":"<id>","scaleId"?:..,"wall"?:..}  — without scope: removed from the main list (all versions); with scaleId+wall: hidden only in that version.
- {"type":"restore_product","theme":"<key>","productId":"<id>","scaleId":..,"wall":..}  — undoes a per-version removal.
- {"type":"replace_link_everywhere","oldLink":..,"newLink":..}  — every product in every theme with that link.
- {"type":"copy_products","fromTheme":"<key>","toTheme":"<key>","mode":"replace"|"append"}  — copies the main list (e.g. to fill an empty theme).
- {"type":"set_theme_scales","theme":"<key>","scaleIds":[..]}  — which color scales the theme offers, in order.
- {"type":"rename_theme","theme":"<key>","name":"..."}
- {"type":"check_links"}  — runs the link check now.
- {"type":"open_preview","packageId":"..","wall":"paint"|"covering"}  — opens the package as a customer sees it.
Every action also has "label": a short Hebrew sentence saying exactly what it will do.
Only propose actions when she asks for a change, or when a fix is clearly what she wants; for questions, just answer (an open_preview action is welcome when it helps). Never invent links or products: if a new link is needed and she did not give one, ask for it. Propose at most 25 actions per answer; for bigger jobs do the first batch and say what remains.

Answer JSON only: {"answer":"Hebrew text (you may use short lines, '- ' bullets and **bold**)","actions":[...]}`

/** Purchases and link problems from the database, short enough for the model. */
export async function packagesContext() {
  const db = getAdmin()
  const [items, links] = await Promise.all([
    db
      .from('order_items')
      .select('package_id, package_name, theme, age_group, design_gender, color_preference, wall_design_option, children, archived_at, created_at, orders(customer_name, is_test, status)')
      .order('created_at', { ascending: false })
      .limit(300)
      .then(unwrap),
    db
      .from('product_link_checks')
      .select('package_id, item_name, url, status, problem, shipping_status, variant_status, handled_at')
      .neq('status', 'ok')
      .limit(400)
      .then(unwrap),
  ])
  const purchases = items
    .filter((i) => !i.orders?.is_test)
    .map((i) => ({
      date: String(i.created_at || '').slice(0, 10),
      customer: i.orders?.customer_name || '',
      packageId: i.package_id,
      theme: i.theme,
      age: i.age_group,
      gender: i.design_gender,
      color: i.color_preference,
      wall: i.wall_design_option,
      children: (Array.isArray(i.children) ? i.children : []).map((c) => `${c?.name || ''} ${c?.age ?? ''}`.trim()).join(', '),
      archived: Boolean(i.archived_at),
    }))
  const linkProblems = links.map((l) => ({
    packageId: l.package_id,
    item: l.item_name,
    url: l.url,
    status: l.status,
    problem: l.problem || l.shipping_status || l.variant_status || '',
    handled: Boolean(l.handled_at),
  }))
  return { purchases, linkProblems }
}

export function cleanAction(raw) {
  if (!raw || typeof raw !== 'object' || !ACTION_TYPES.includes(raw.type)) return null
  const action = JSON.parse(JSON.stringify(raw))
  action.label = clip(action.label, 300) || action.type
  return action
}

export async function askPackagesAgent({ message, history, catalog }) {
  if (!geminiConfigured()) throw new HttpError(503, 'מפתח ה-AI לא מוגדר בשרת')
  const ask = clip(message, 3000).trim()
  if (!ask) throw new HttpError(400, 'כתבו שאלה או בקשה')
  const structure = clip(typeof catalog === 'string' ? catalog : JSON.stringify(catalog ?? {}), 600000)
  const { purchases, linkProblems } = await packagesContext()
  const turns = (Array.isArray(history) ? history : [])
    .slice(-10)
    .map((t) => `${t.role === 'assistant' ? 'Agent' : 'Admin'}: ${clip(t.text, 1500)}`)
    .join('\n')

  const prompt = `${SYSTEM}

=== PACKAGE STRUCTURE (live, from the admin) ===
${structure}

=== PURCHASES (newest first, test orders excluded) ===
${JSON.stringify(purchases)}

=== LINK PROBLEMS (status not ok; "handled" = the admin marked it as dealt with) ===
${JSON.stringify(linkProblems)}

${turns ? `=== CONVERSATION SO FAR ===\n${turns}\n` : ''}
=== HER MESSAGE NOW ===
${ask}`

  const { json, model } = await generateWithFallback(
    'reasoning',
    { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2 } },
    { timeoutMs: 100000, timeoutMessage: 'הסוכן לא ענה בזמן, נסו שאלה ממוקדת יותר', errorMessage: 'הסוכן לא הצליח לענות, נסו שוב' },
  )
  const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')
  let answer
  try {
    answer = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    // A plain-text answer is still useful.
    return { answer: clip(text, 6000) || 'לא התקבלה תשובה, נסו שוב', actions: [], model }
  }
  return {
    answer: clip(answer?.answer, 8000) || 'הנה',
    actions: (Array.isArray(answer?.actions) ? answer.actions : []).map(cleanAction).filter(Boolean).slice(0, 25),
    model,
  }
}
