import { HttpError } from './http.js'
import { geminiConfigured, geminiJson } from './gemini.js'

/**
 * The admin's AI design assistant: turns a request in plain Hebrew ("make the wall cards smaller on
 * the phone") into a CSS change for the live site. The CSS is previewed in the admin's browser and
 * only published when she approves it; every change can be turned off or deleted afterwards.
 */

const MAX_CSS = 12000

const SITE_GUIDE = `The site is "Petite Dreams", a Hebrew (RTL) kids'-room design service. React + Tailwind CSS v4 (utility classes such as "px-4", "text-[15px]", "sm:grid-cols-2").
Brand: background #F8F6F2 / #F7F4EF, ink #3C3834, brown #7F5E40 (buttons, stars), soft beige #EFEAE3, borders #E4DDD4, sage lines #A9AA97, muted text #6F6A64. Fonts are already loaded; keep them unless asked.
Breakpoints: phone < 640px, "sm" ≥ 640px, "md" ≥ 768px, "lg" ≥ 1024px. Use @media (max-width: 639px) for phone-only changes and @media (min-width: 640px) for desktop-only.
Never make anything wider than the phone screen: no fixed pixel widths, no flex-wrap:nowrap rows whose items cannot shrink (give the items flex:1 1 0 and min-width:0), and scope grid/flex changes to the one section asked about (e.g. section:has([data-site-text="..."])) so they do not hit similar blocks elsewhere.
The <html> element carries data-route with the current path (for example html[data-route="/questionnaire"]). Prefix every selector with it when the change is for this page only; use plain selectors only when she clearly wants the change on every page (for example the header or footer).
Stable hooks: prefer data-* attributes and element structure from the outline (e.g. [data-wall-options] > *, footer, header nav). Tailwind class names can be targeted with attribute selectors such as [class~="text-[15px]"] only when nothing else fits — escape them correctly.
Use !important on every declaration (utility classes would otherwise win).`

/** Removes anything that is not plain styling: imports, external URLs, scripts, html. */
export function sanitizeCss(css) {
  let out = String(css || '').replace(/<\/?style[^>]*>/gi, '').replace(/<[^>]*>/g, '')
  out = out.replace(/@import[^;]*;?/gi, '')
  out = out.replace(/@charset[^;]*;?/gi, '')
  out = out.replace(/expression\s*\(/gi, '(')
  out = out.replace(/javascript:/gi, '')
  out = out.replace(/behavior\s*:/gi, 'x-behavior:')
  // Only the site's own files and inline images may be loaded.
  out = out.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (match, quote, href) => {
    const value = href.trim()
    if (value.startsWith('/') && !value.startsWith('//')) return `url("${value}")`
    if (/^data:image\/(png|jpeg|webp|gif|svg\+xml);/i.test(value)) return match
    return 'none'
  })
  out = out.trim()
  if (out.length > MAX_CSS) throw new HttpError(422, 'השינוי שה-AI הציע ארוך מדי, נסו בקשה ממוקדת יותר')
  const opens = (out.match(/{/g) || []).length
  const closes = (out.match(/}/g) || []).length
  if (opens !== closes) throw new HttpError(422, 'ה-AI החזיר עיצוב לא תקין, נסו לנסח שוב')
  return out
}

const clip = (value, max) => String(value ?? '').slice(0, max)

const TEXT_MAX = 4000

const pageBlock = ({ path, viewport, focus, outline, textList, imageList }) => `Current page: ${clip(path, 200)} — her screen: ${clip(viewport, 40)}.
${focus ? `She pointed at this element (most important):\n${clip(focus, 4000)}\n` : ''}
Outline of the page as she sees it (tag, data attributes, classes, short text; data-site-text / data-site-image mark editable texts and images):
${clip(outline, 24000)}

TEXTS on this page (key: current text):
${textList.map((t) => `- ${t.key}: ${JSON.stringify(t.text)}`).join('\n') || '(none)'}

IMAGES on this page (key: current url — alt):
${imageList.map((t) => `- ${t.key}: ${t.src} — ${t.alt}`).join('\n') || '(none)'}
`

/** The one-box agent in the admin: it acts on her words at once (every change can be undone). */
function wholeSitePrompt({ sitePages, files, uploads = [], notes = [], footer, publishedCss, turns, ask }) {
  return `${SITE_GUIDE}

You are the editing agent of the "Petite Dreams" website. The site owner (a designer, not a developer) writes in Hebrew what she wants changed, from the admin panel. Your job is to MAKE the change, right now.

How to work:
- Every change is applied at once and has an undo button, so ACT on the most sensible reading of her words. Do not ask questions when you can reasonably tell what she means. If several places could fit, pick the one that best matches her words (a text she quotes is the text to change; "the title" with no page means the most prominent one she is likely looking at), make the change, and say in the summary exactly where you changed it.
- Ask a question ONLY if you truly cannot tell what to change at all. Never ask her for technical details: no keys, no paths, no URLs, no CSS, no element names. Speak like a helpful person, in plain warm Hebrew.
- When she quotes an old text and a new text, replace the old with the new exactly as she wrote it.
- She is now on the admin panel screen listed below as /admin. If she talks about something "here", "in this screen", "in the admin" or a text from the admin panel, change it there (texts only).

What you can change:
1. TEXTS with a key (listed per page under TEXTS) — return them in "texts" by key. Prefer this when the text is in that list.
2. ANY OTHER TEXT shown on a page (listed per page under OTHER TEXTS, including the admin panel) — return it in "replacements" as {"find": exact current text as listed, "replace": new text, "page": the page path, or "*" if it should change on every page}.
3. IMAGES (listed per page under IMAGES) — in "images" by key; the new value must be the url of a picture she attached or one already on the site. Never invent a url.
4. FOOTER (every page) — key "footer.config" in "texts", value is the whole JSON below as a string.
5. EVERYTHING ELSE goes to the site's code: any design or look change (colors, sizes, fonts, spacing, shadows, fades, corners, borders), removing or adding an icon, a button, a section or a field, layout, the admin panel's design, how something works. Then set "needsCode": true and leave the other fields empty — a developer agent will change the site's real code. Only a change of words or of a picture is done here without code.
6. SAVING MATERIAL FOR LATER: when she sends material to keep and not act on yet (a brief or a part of one — "חלק 4 מתוך 15", "שמור", "אל תתחיל עד…", a long spec she says she will continue), do NOT change anything: return "note": {"title": "a short Hebrew title, e.g. בריף דף הבית — חלק 4 מתוך 15"}; her whole message is saved as it is. In the summary confirm in one sentence what was saved (and the part number). When she later says to start ("תתחיל", "בצע"), that is a request to act on the SAVED NOTES: usually code ("needsCode": true).
${notes.length ? `SAVED NOTES so far: ${notes.map((n) => `"${n.title}"`).join(', ')}.` : ''}
${files.length ? 'She attached pictures (you can see them): a picture to put on the site, or a reference for the look she wants — decide from her words.' : ''}

All pages:
${sitePages
  .map(
    (pg) => `
### PAGE ${pg.path} (${pg.label})
TEXTS (key: current text):
${pg.texts.map((t) => `- ${t.key}: ${JSON.stringify(t.text)}`).join('\n') || '(none)'}
OTHER TEXTS:
${pg.visible.map((t) => `- ${JSON.stringify(t)}`).join('\n') || '(none)'}
IMAGES (key: current url — alt):
${pg.images.map((t) => `- ${t.key}: ${t.src} — ${t.alt}`).join('\n') || '(none)'}${pg.outline ? `\nOUTLINE (for design changes):\n${pg.outline}` : ''}`,
  )
  .join('\n')}

FOOTER JSON:
${clip(footer, 3000) || '(default)'}

${files.length ? `ATTACHED PICTURES:\n${files.map((f) => `- picture ${f.n}${f.name ? ` (${f.name})` : ''}: ${f.url}`).join('\n')}\n` : ''}${
    uploads.length
      ? `UPLOADED VIDEOS AND FILES (${uploads.some((u) => u.now) ? 'the first ones are attached to this request; ' : ''}the rest are from her uploads library):\n${uploads.map((u) => `- ${u.kind}${u.name ? ` "${u.name}"` : ''}${u.now ? ' (attached now)' : ''}: ${u.url}`).join('\n')}\nPutting a video or a file (PDF) on the site, or a picture where there is no IMAGES slot for it, is a code change: set "needsCode": true — the developer agent receives these files.\n`
      : ''
  }
Design changes already live:
${clip(publishedCss, 4000) || '(none)'}

${turns ? `Conversation so far:\n${turns}\n` : ''}
Her request now: ${ask || '(only pictures attached)'}

Answer JSON only: {"needsCode":false,"note":null,"texts":{"<key>":"new text"},"replacements":[{"find":"...","replace":"...","page":"/path or *"}],"images":{"<key>":"url"},"css":"","summary":"one or two short Hebrew sentences: what you changed and where, in plain words (no keys or code)","scope":"page" or "site"}`
}

const siteBlock = (sitePages) => `She writes from the admin panel, not from a page: the change can be anywhere on the site. All the site's pages:
${sitePages
  .map(
    (pg) => `
### PAGE ${pg.path} (${pg.label})
TEXTS (key: current text):
${pg.texts.map((t) => `- ${t.key}: ${JSON.stringify(t.text)}`).join('\n') || '(none)'}
IMAGES (key: current url — alt):
${pg.images.map((t) => `- ${t.key}: ${t.src} — ${t.alt}`).join('\n') || '(none)'}
OUTLINE (desktop):
${pg.outline || '(none)'}`,
  )
  .join('\n')}
`
const MAX_ATTACHMENTS = 4

/** A site text the page shows (key + current text), as the browser collected it. */
function cleanTextList(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 400)
    .map((t) => ({ key: clip(t?.key, 120), text: clip(t?.text, 1200) }))
    .filter((t) => /^[\w.-]+$/.test(t.key))
}
function cleanImageList(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, 120)
    .map((t) => ({ key: clip(t?.key, 120), src: clip(t?.src, 500), alt: clip(t?.alt, 120) }))
    .filter((t) => /^[\w.-]+$/.test(t.key))
}
/** Pictures she attached in the chat: uploaded already (url) and sent small (dataUrl) so the AI can see them. */
/** Videos and files she uploaded (not looked at by the AI; placed on the site by the code agent). */
function cleanUploads(list, media) {
  const ok = (a) => /^https:\/\/\S+$/.test(String(a?.url || '').trim())
  const kindOf = (a) => (a?.kind === 'video' || a?.kind === 'file' || a?.kind === 'image' ? a.kind : 'file')
  const now = (Array.isArray(list) ? list : []).slice(0, MAX_ATTACHMENTS).filter((a) => ok(a) && kindOf(a) !== 'image').map((a) => ({ url: String(a.url).trim(), name: clip(a?.name, 80), kind: kindOf(a), now: true }))
  const earlier = (Array.isArray(media) ? media : []).filter(ok).slice(-30).map((a) => ({ url: String(a.url).trim(), name: clip(a?.name, 80), kind: kindOf(a), now: false }))
  return [...now, ...earlier.filter((m) => !now.some((a) => a.url === m.url))]
}

function cleanAttachments(list) {
  return (Array.isArray(list) ? list : [])
    .slice(0, MAX_ATTACHMENTS)
    .map((a, i) => {
      const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(a?.dataUrl || ''))
      const url = String(a?.url || '').trim()
      return match && /^https:\/\/\S+$/.test(url) ? { n: i + 1, url, name: clip(a?.name, 80), mimeType: match[1], data: match[2] } : null
    })
    .filter(Boolean)
}

/**
 * The site agent: one request in plain Hebrew → design (CSS), text and image changes for the live site,
 * all previewed in her browser and published together only when she approves.
 */
export async function suggestStyleChange({ request, path, viewport, outline, focus, history, draftCss, publishedCss, texts, images, draftTexts, footer, attachments, media, notes, pages }) {
  if (!geminiConfigured()) throw new HttpError(503, 'מפתח ה-AI לא מוגדר בשרת')
  const ask = clip(request, 6000).trim()
  const files = cleanAttachments(attachments)
  const uploads = cleanUploads(attachments, media)
  if (!ask && !files.length && !uploads.some((u) => u.now)) throw new HttpError(400, 'כתבו מה לשנות')
  // Whole-site mode: every page's texts, images and outline, from the admin tab's one text box.
  const sitePages = (Array.isArray(pages) ? pages : []).slice(0, 15).map((pg) => ({
    path: clip(pg?.path, 120),
    label: clip(pg?.label, 60),
    outline: clip(pg?.outline, 9000),
    texts: cleanTextList(pg?.texts),
    images: cleanImageList(pg?.images),
    visible: (Array.isArray(pg?.visible) ? pg.visible : []).slice(0, 400).map((t) => clip(t, 400).trim()).filter(Boolean),
  }))
  const wholeSite = sitePages.length > 0
  const textList = wholeSite ? sitePages.flatMap((pg) => pg.texts) : cleanTextList(texts)
  const imageList = wholeSite ? sitePages.flatMap((pg) => pg.images) : cleanImageList(images)
  const pending = draftTexts && typeof draftTexts === 'object' ? draftTexts : {}
  const turns = (Array.isArray(history) ? history : [])
    .slice(-12)
    .map((t) => `${t.role === 'assistant' ? 'Agent' : 'Admin'}: ${clip(t.text, 1500)}`)
    .join('\n')
  const savedNotes = (Array.isArray(notes) ? notes : []).filter((n) => n && n.title).slice(-40).map((n) => ({ title: clip(n.title, 120) }))
  const prompt = wholeSite
    ? wholeSitePrompt({ sitePages, files, uploads, notes: savedNotes, footer, publishedCss, turns, ask })
    : `${SITE_GUIDE}

You are the site agent of "Petite Dreams". The admin (the designer who owns the site, not a developer) asks for changes on the live site, in Hebrew. You can change three things, and you do exactly what she asked, nothing more:
1. DESIGN — CSS for sizes, colors, spacing, alignment, hiding parts, phone vs desktop.
2. TEXTS — any text in the TEXTS list below, by its key. Keep the site's warm, simple Hebrew voice. Use "\\n" for a line break. Only keys from the list.
3. IMAGES — any image in the IMAGES list below, by its key. The new value must be the url of a picture she attached (ATTACHED PICTURES) or a url already shown on the site. Never invent a url.
${files.length ? 'She attached pictures (you can see them). They may be a picture to put on the site, or a reference for the look she wants (colors, layout, style) — decide from her words; if it is unclear which, ask.' : ''}
${wholeSite ? siteBlock(sitePages) : pageBlock({ path, viewport, focus, outline, textList, imageList })}
FOOTER (every page; key "footer.config", value is this JSON — to change it return the whole JSON as a string):
${clip(footer, 3000) || '(default)'}

${files.length ? `ATTACHED PICTURES:\n${files.map((f) => `- picture ${f.n}${f.name ? ` (${f.name})` : ''}: ${f.url}`).join('\n')}\n` : ''}
CSS already live on the site (published earlier; you may override it):
${clip(publishedCss, 6000) || '(none)'}

${!wholeSite && (draftCss || Object.keys(pending).length) ? `Your previous suggestion in this conversation, which she is looking at now (refine it rather than starting over; return the FULL updated css and ALL text/image changes you still want):\ncss:\n${clip(draftCss, 6000) || '(none)'}\ntexts/images: ${clip(JSON.stringify(pending), 6000)}\n` : ''}
${turns ? `Conversation so far:\n${turns}\n` : ''}
Her request now: ${ask || '(only pictures attached)'}

Rules: CSS only for design (no JavaScript, no HTML, no @import, no external URLs in CSS). ${
    wholeSite
      ? 'Your changes are applied at once, without a preview. Find the right page and element yourself from the pages above. For a change on one page prefix every CSS selector with html[data-route="<that page path>"]. Return in css ONLY the new CSS for this request (earlier changes stay live). If a text she names appears on several pages, change it where it fits her words (or everywhere if she says so).'
      : 'If what she wants is on another page, tell her to open that page.'
  } If the request is unclear, change nothing and ask one short question in Hebrew.
Answer JSON: {"css":"${wholeSite ? 'new css' : 'full css'} or \\"\\"","texts":{"<key>":"new text"},"images":{"<key>":"url"},"summary":"one or two short Hebrew sentences describing what you changed, in her words","scope":"page" or "site"}`

  const parts = [{ text: prompt }]
  for (const f of files) parts.push({ text: `Picture ${f.n}:` }, { inlineData: { mimeType: f.mimeType, data: f.data } })
  // The one-box agent decides by itself where a change belongs: the stronger model.
  const answer = await geminiJson(parts, { timeoutMs: 90000, kind: wholeSite ? 'reasoning' : 'text' })

  // Replacing any visible text (also texts not set up for editing, and the admin panel).
  const visibleByPage = new Map(sitePages.map((pg) => [pg.path, new Set([...pg.visible, ...pg.texts.map((t) => t.text.replace(/\s+/g, ' ').trim())])]))
  const shownAnywhere = (find) => [...visibleByPage.values()].some((set) => set.has(find) || (find.length >= 6 && [...set].some((t) => t.includes(find))))
  const replacements = (Array.isArray(answer?.replacements) ? answer.replacements : [])
    .slice(0, 30)
    .map((r) => ({ find: clip(r?.find, 400).replace(/\s+/g, ' ').trim(), replace: clip(r?.replace, TEXT_MAX).replace(/<[^>]*>/g, ''), page: clip(r?.page, 120) || '*' }))
    .filter((r) => r.find && r.find !== r.replace && wholeSite && shownAnywhere(r.find))
    .map((r) => ({ ...r, page: r.page === '*' || visibleByPage.has(r.page) ? r.page : '*' }))
  const textKeys = new Set(textList.map((t) => t.key))
  const allowedUrls = new Set([...files.map((f) => f.url), ...imageList.map((i) => i.src)])
  const imageKeys = new Set(imageList.map((i) => i.key))
  const outTexts = {}
  for (const [key, value] of Object.entries(answer?.texts && typeof answer.texts === 'object' ? answer.texts : {})) {
    if (key === 'footer.config') {
      try {
        const parsed = JSON.parse(String(value))
        if (parsed && typeof parsed === 'object') outTexts[key] = JSON.stringify(parsed).slice(0, TEXT_MAX)
      } catch {
        // not valid JSON: ignored
      }
    } else if (textKeys.has(key) && typeof value === 'string') outTexts[key] = value.replace(/<[^>]*>/g, '').slice(0, TEXT_MAX)
  }
  const outImages = {}
  for (const [key, value] of Object.entries(answer?.images && typeof answer.images === 'object' ? answer.images : {})) {
    if (imageKeys.has(key) && allowedUrls.has(String(value).trim())) outImages[key] = String(value).trim()
  }
  if (wholeSite && answer?.note && typeof answer.note === 'object' && clip(answer.note.title, 120).trim()) {
    return { note: { title: clip(answer.note.title, 120).trim() }, css: '', texts: {}, images: {}, replacements: [], summary: clip(answer?.summary, 600) || 'שמרתי', scope: 'site' }
  }
  if (wholeSite && answer?.needsCode === true) {
    return { needsCode: true, css: '', texts: {}, images: {}, replacements: [], summary: clip(answer?.summary, 600), scope: 'site' }
  }
  return {
    css: wholeSite ? '' : sanitizeCss(answer?.css),
    texts: outTexts,
    images: outImages,
    replacements,
    summary: clip(answer?.summary, 600) || 'הנה ההצעה',
    scope: answer?.scope === 'site' ? 'site' : 'page',
  }
}
