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

export async function suggestStyleChange({ request, path, viewport, outline, focus, history, draftCss, publishedCss }) {
  if (!geminiConfigured()) throw new HttpError(503, 'מפתח ה-AI לא מוגדר בשרת')
  const ask = clip(request, 1500).trim()
  if (!ask) throw new HttpError(400, 'כתבו מה לשנות')
  const turns = (Array.isArray(history) ? history : [])
    .slice(-8)
    .map((t) => `${t.role === 'assistant' ? 'Assistant' : 'Admin'}: ${clip(t.text, 600)}`)
    .join('\n')
  const prompt = `${SITE_GUIDE}

You are the site's design assistant. The admin (the designer who owns the site, not a developer) asks for a visual change. Write the CSS that does exactly that, nothing more.
Current page: ${clip(path, 200)} — her screen: ${clip(viewport, 40)}.
${focus ? `She pointed at this element (most important):\n${clip(focus, 4000)}\n` : ''}
Outline of the page as she sees it (tag, data attributes, classes, short text):
${clip(outline, 24000)}

CSS already live on the site (published earlier; you may override it):
${clip(publishedCss, 6000) || '(none)'}

${draftCss ? `Your previous suggestion in this conversation, which she is looking at now (refine it rather than starting over, and return the full updated CSS):\n${clip(draftCss, 6000)}\n` : ''}
${turns ? `Conversation so far:\n${turns}\n` : ''}
Her request now: ${ask}

Rules: CSS only (no JavaScript, no HTML, no @import, no external URLs). You cannot change texts or images — if she asks for that, set css to "" and explain in Hebrew that texts and pictures are changed in "טקסטים באתר" (edit mode on the page). If the request is unclear, set css to "" and ask one short question in Hebrew.
Answer JSON: {"css":"...","summary":"one or two short Hebrew sentences describing what you changed, in her words","scope":"page" or "site"}`
  const answer = await geminiJson([{ text: prompt }], { timeoutMs: 60000 })
  return {
    css: sanitizeCss(answer?.css),
    summary: clip(answer?.summary, 600) || 'הנה ההצעה',
    scope: answer?.scope === 'site' ? 'site' : 'page',
  }
}
