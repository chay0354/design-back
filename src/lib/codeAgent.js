import ts from 'typescript'
import { HttpError } from './http.js'
import { isReasoningModel } from './openai.js'

/**
 * The code agent: when a change cannot be made with texts, images or styling (remove an icon, change
 * the admin panel, move or add things…), the site agent changes the site's real code, the way a
 * developer would. It reads the site's source from GitHub, picks the files that matter, writes exact
 * search-and-replace edits, checks them (syntax, leftovers that fail the strict build) and commits them
 * to a separate branch. Vercel builds that branch as a test; only a change that built is moved to the
 * site's main branch (and goes live). A change that does not build never touches the live site, and
 * every change can be undone with one click.
 *
 * Needs GITHUB_TOKEN (fine-grained, the site repository only: Contents read/write, Commit statuses read).
 */

const API = 'https://api.github.com'
const repo = () => process.env.CODE_AGENT_REPO || 'chay0354/design-front'
const branch = () => process.env.CODE_AGENT_BRANCH || 'main'
export const codeAgentConfigured = () => Boolean(process.env.GITHUB_TOKEN)

/** Only the site's own source files may be read and changed. */
export const EDITABLE = /^src\/.+\.(tsx?|css)$/

const clip = (value, max) => String(value ?? '').slice(0, max)

async function gh(path, { method = 'GET', body } = {}) {
  if (!codeAgentConfigured()) throw new HttpError(503, 'הסוכן עוד לא מחובר לקוד של האתר (חסר GITHUB_TOKEN בשרת)')
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    console.error('GitHub request failed', method, path, res.status, json?.message)
    if (res.status === 401) throw new HttpError(503, 'הגישה לקוד של האתר נדחתה (GITHUB_TOKEN לא תקין)')
    if (res.status === 403 || res.status === 404) throw new HttpError(503, 'אין לסוכן הרשאה לקוד של האתר (בדקו את הרשאות GITHUB_TOKEN)')
    if (res.status === 409 || res.status === 422) throw new HttpError(409, 'הקוד השתנה בדיוק עכשיו, נסו שוב')
    throw new HttpError(502, 'החיבור לקוד של האתר נכשל, נסו שוב')
  }
  return json
}

// --- reading the source ---
let cache = null // { sha, files: Map<path, text> }

async function headSha() {
  const ref = await gh(`/repos/${repo()}/git/ref/heads/${branch()}`)
  return ref.object.sha
}

/** All editable source files at the branch head (kept in memory until the head moves). */
export async function loadSource() {
  const sha = await headSha()
  if (cache?.sha === sha) return cache
  const tree = await gh(`/repos/${repo()}/git/trees/${sha}?recursive=1`)
  const paths = (tree.tree || []).filter((n) => n.type === 'blob' && EDITABLE.test(n.path) && n.size < 400000).map((n) => n.path)
  const files = new Map()
  // GraphQL reads many files in one request.
  const [owner, name] = repo().split('/')
  for (let i = 0; i < paths.length; i += 40) {
    const chunk = paths.slice(i, i + 40)
    const fields = chunk.map((p, j) => `f${j}: object(expression: ${JSON.stringify(`${sha}:${p}`)}) { ... on Blob { text } }`).join('\n')
    const data = await gh('/graphql', { method: 'POST', body: { query: `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${fields} } }` } })
    const repoData = data?.data?.repository || {}
    chunk.forEach((p, j) => {
      const text = repoData[`f${j}`]?.text
      if (typeof text === 'string') files.set(p, text)
    })
  }
  cache = { sha, files }
  return cache
}

/** Files that contain words or phrases from her request or from the screen she is on, best first. */
export function searchSource(files, phrases) {
  const wanted = [...new Set(phrases.map((p) => String(p).trim()).filter((p) => p.length >= 2))].slice(0, 60)
  const hits = []
  for (const [path, text] of files) {
    let score = 0
    const lines = []
    for (const phrase of wanted) {
      const at = text.indexOf(phrase)
      if (at === -1) continue
      score += phrase.length >= 8 ? 3 : 1
      if (lines.length < 4) {
        const lineNo = text.slice(0, at).split('\n').length
        lines.push(`${lineNo}: ${clip(text.split('\n')[lineNo - 1].trim(), 160)}`)
      }
    }
    if (score) hits.push({ path, score, lines })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 15)
}

/** Phrases worth searching for: quoted texts, Hebrew word runs, latin words. */
export function phrasesOf(...texts) {
  const out = []
  for (const t of texts) {
    const s = String(t || '')
    for (const m of s.matchAll(/["“”״']([^"“”״']{2,80})["“”״']/g)) out.push(m[1])
    for (const m of s.matchAll(/[֐-׿][֐-׿\s,.-]{3,60}[֐-׿]/g)) out.push(m[0].trim())
    for (const m of s.matchAll(/[A-Za-z][A-Za-z0-9_-]{3,40}/g)) out.push(m[0])
  }
  return out
}

// --- the edits ---
/** Applies exact search/replace edits; every "find" must appear exactly once in its file. */
export function applyEdits(files, edits) {
  const changed = new Map()
  const problems = []
  for (const [i, e] of edits.entries()) {
    const path = String(e?.path || '')
    if (!EDITABLE.test(path)) {
      problems.push(`edit ${i + 1}: ${path} is not a source file that may be changed`)
      continue
    }
    const current = changed.get(path) ?? files.get(path)
    if (current === undefined && !e.create) {
      problems.push(`edit ${i + 1}: ${path} does not exist`)
      continue
    }
    if (e.create) {
      if (current !== undefined) problems.push(`edit ${i + 1}: ${path} already exists`)
      else changed.set(path, String(e.replace ?? ''))
      continue
    }
    const find = String(e.find ?? '')
    const count = find ? current.split(find).length - 1 : 0
    if (count !== 1) {
      problems.push(`edit ${i + 1} in ${path}: the "find" text appears ${count} times (it must appear exactly once, copied exactly from the file)`)
      continue
    }
    changed.set(path, current.replace(find, () => String(e.replace ?? '')))
  }
  return { changed, problems }
}

const RULES = `The site: "Petite Dreams", a Hebrew (RTL) kids'-room design service. React 19 + TypeScript (strict) + Vite + Tailwind CSS v4 (utility classes, also arbitrary ones like [mask-image:...]) + react-router + lucide-react icons. Admin panel: src/pages/AdminPage.tsx (tabs) and src/components/admin/*. Public pages: src/pages/* (home HomePage, about, faq, tips, gift voucher GiftVoucherPage, questionnaire…). Shared parts: src/components/*. Global CSS: src/index.css.
Texts inside <EditableText k="..."> are defaults; the admin may have changed them in the database, so the words she sees on screen may differ from the code — search for distinctive words, the k="..." key, the page component, or nearby class names.
The project must compile with strict "tsc": remove imports you stop using, keep types right. Do not touch tests, configuration, payments, authentication or data-saving logic unless she asked exactly for that.`

const SYSTEM = `${RULES}

You are the site's developer, working like a careful senior engineer in a code editor. The site owner (a designer, not a developer) writes in Hebrew what she wants changed. Make exactly that change in the code, completely, keeping the site's style.
Work with the tools: search to find where things are, read the files (read before you edit), edit with exact search-and-replace, then call finish. Look at how the element is really built (classes, masks, gradients, overlays, pseudo-elements, wrappers) and change the real source of what she sees — never stack overrides on top. If something appears in several places she means, change all of them.
Never store her messages, briefs, notes or pasted texts in code files to "keep them for later": they are saved for you outside the code (see SAVED NOTES). Only write code that the site uses.
Your summary must describe exactly what you did (never say "full width" if you limited the width).
Be efficient: a few searches and reads, then edit. When you are done call finish with a short plain Hebrew summary of what changed (no code, no file names). If it truly cannot be done, call finish without edits and explain why in plain Hebrew.`

const TOOLS = [
  {
    name: 'search',
    description: 'Search all source files (src/**/*.ts, .tsx, .css) for a regular expression (JavaScript syntax, case-insensitive). Returns matching lines with file and line number.',
    parameters: { type: 'object', properties: { pattern: { type: 'string' } }, required: ['pattern'] },
  },
  {
    name: 'list_files',
    description: 'List source files whose path contains the given text (empty for all).',
    parameters: { type: 'object', properties: { contains: { type: 'string' } }, required: ['contains'] },
  },
  {
    name: 'read_file',
    description: 'Read a source file (with line numbers). Optional line range.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, from: { type: 'integer' }, to: { type: 'integer' } }, required: ['path'] },
  },
  {
    name: 'edit_file',
    description: 'Replace an exact piece of a file. "find" must be copied exactly from the file (without the line numbers) and appear exactly once.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, find: { type: 'string' }, replace: { type: 'string' } }, required: ['path', 'find', 'replace'] },
  },
  {
    name: 'create_file',
    description: 'Create a new source file under src/.',
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
  },
  {
    name: 'finish',
    description: 'Finish: the edits made so far are saved and published.',
    parameters: { type: 'object', properties: { summary: { type: 'string' }, commitMessage: { type: 'string' } }, required: ['summary'] },
  },
].map((fn) => ({ type: 'function', function: fn }))

const OPENAI = 'https://api.openai.com/v1/chat/completions'
const CODE_MODELS = () => [...new Set([process.env.CODE_AGENT_MODEL, 'gpt-4.1', 'gpt-6.2-sol', 'gpt-4o'].filter(Boolean))]
let codeModel = null

async function chat(messages, deadline) {
  if (!process.env.OPENAI_API_KEY) throw new HttpError(503, 'מפתח OpenAI לא מוגדר בשרת')
  let last = ''
  for (const model of [...new Set([codeModel, ...CODE_MODELS()].filter(Boolean))]) {
    const body = { model, messages, tools: TOOLS, tool_choice: 'required' }
    if (isReasoningModel(model)) body.reasoning_effort = 'low'
    const res = await fetch(OPENAI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(Math.max(15000, deadline - Date.now())),
    }).catch((err) => {
      if (err?.name === 'TimeoutError') return null
      throw err
    })
    if (!res) return null // out of time for this round; the client continues
    const json = await res.json().catch(() => ({}))
    if (res.ok) {
      codeModel = model
      return json.choices?.[0]?.message
    }
    last = json?.error?.message || String(res.status)
    console.error('code agent model failed', model, res.status, last)
    if (res.status === 404 || json?.error?.code === 'model_not_found') continue
    if (res.status === 401) throw new HttpError(503, 'מפתח ה-OpenAI לא תקין')
    if (res.status === 429) throw new HttpError(503, /quota|billing|credit/i.test(String(last)) ? 'נגמר הקרדיט בחשבון ה-OpenAI. צריך להוסיף קרדיט בחשבון (platform.openai.com ← Billing) ואז לנסות שוב' : 'שירות ה-AI עמוס כרגע, נסו שוב בעוד דקה')
    throw new HttpError(502, 'שירות ה-AI החזיר שגיאה')
  }
  throw new HttpError(502, `לא נמצא מודל זמין (${clip(last, 100)})`)
}

const numbered = (text, from = 1, to = Infinity) => {
  const lines = text.split('\n')
  const a = Math.max(1, from)
  const b = Math.min(lines.length, to, a + 499)
  return `${lines.slice(a - 1, b).map((l, i) => `${a + i}\t${l}`).join('\n')}${b < lines.length ? `\n… (${lines.length} lines; read more with from=${b + 1})` : ''}`
}

/** Runs one tool call against the source plus the edits made so far. Returns [result text, activity line]. */
export function runTool(name, args, files, changed, originals = {}) {
  const view = (path) => (changed[path] !== undefined ? changed[path] : files.get(path))
  const all = () => [...new Set([...files.keys(), ...Object.keys(changed)])].filter((p) => view(p) !== null && view(p) !== undefined)
  if (name === 'search') {
    let re
    try {
      re = new RegExp(String(args.pattern || ''), 'i')
    } catch {
      re = new RegExp(String(args.pattern || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
    }
    const out = []
    for (const path of all()) {
      view(path)
        .split('\n')
        .forEach((line, i) => {
          if (out.length < 60 && re.test(line)) out.push(`${path}:${i + 1}: ${clip(line.trim(), 200)}`)
        })
    }
    return [out.join('\n') || 'no matches', `מחפש בקוד: ${clip(args.pattern, 60)}`]
  }
  if (name === 'list_files') {
    const list = all().filter((p) => p.includes(String(args.contains || '')))
    return [list.join('\n') || 'no files', 'עובר על רשימת הקבצים']
  }
  if (name === 'read_file') {
    const text = view(String(args.path))
    if (typeof text !== 'string') return [`${args.path} does not exist`, '']
    return [numbered(text, Number(args.from) || 1, Number(args.to) || Infinity), `קורא את ${String(args.path).split('/').pop()}`]
  }
  if (name === 'edit_file' || name === 'create_file') {
    const edit = name === 'create_file' ? { path: args.path, create: true, replace: args.content } : args
    const current = new Map(all().map((p) => [p, view(p)]))
    const { changed: next, problems } = applyEdits(current, [edit])
    if (problems.length) return [`not applied: ${problems[0]}`, '']
    for (const [path, content] of next) {
      if (!(path in originals)) originals[path] = files.has(path) ? files.get(path) : null
      changed[path] = content
    }
    return ['applied', `עורך את ${String(args.path).split('/').pop()}`]
  }
  return [`unknown tool ${name}`, '']
}

/** Syntax errors in a changed file (what made the build fail when a long text was pasted into code). */
export function syntaxProblems(path, text) {
  if (typeof text !== 'string' || !/\.tsx?$/.test(path)) return []
  const out = ts.transpileModule(text, { reportDiagnostics: true, fileName: path.split('/').pop(), compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } })
  return (out.diagnostics || []).slice(0, 8).map((d) => {
    const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : '?'
    return `${path}:${line}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`
  })
}

/** Imports and top-level declarations in a changed file that nothing uses (strict tsc fails on them). */
export function unusedNames(path, text) {
  if (typeof text !== 'string' || !/\.tsx?$/.test(path)) return []
  const names = new Set()
  for (const m of text.matchAll(/^import\s+(?:type\s+)?([^'"]+?)\s+from\s+['"]/gm)) {
    const clause = m[1]
    const def = /^([A-Za-z_$][\w$]*)\s*(,|$)/.exec(clause.trim())
    if (def) names.add(def[1])
    const braces = /\{([^}]*)\}/.exec(clause)
    if (braces) for (const part of braces[1].split(',')) {
      const local = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim()
      if (local) names.add(local)
    }
  }
  for (const m of text.matchAll(/^(?:function|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1])
  const out = []
  for (const name of names) {
    const uses = text.match(new RegExp(`(?<![\\w$])(?<![^.]\\.)${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'))?.length ?? 0
    if (uses <= 1) out.push(`${path}: ${name}`)
  }
  return out
}

/** Notes and briefs she saved in the agent (outside the code), for requests that refer to them. */
export function describeNotes(notes) {
  const list = (Array.isArray(notes) ? notes : []).filter((n) => n && typeof n.text === 'string' && n.text.trim())
  if (!list.length) return ''
  let budget = 60000
  const parts = []
  for (const n of list) {
    const text = clip(n.text, Math.max(0, budget))
    budget -= text.length
    parts.push(`--- ${clip(n.title, 120) || 'הערה'} ---\n${text}`)
    if (budget <= 0) break
  }
  return `SAVED NOTES (briefs and material she saved in the agent; use them when her request refers to them):\n${parts.join('\n\n')}`
}

const KIND = { image: 'picture', video: 'video', file: 'file' }
/** Files she uploaded (now, and earlier in her uploads library), with how to put each kind on the site. */
export function describeUploads(attachments, media) {
  const ok = (a) => /^https:\/\/\S+$/.test(String(a?.url || '')) && !/["'<>\s]/.test(String(a.url))
  const kind = (a) => (KIND[a?.kind] ? a.kind : /\.(mp4|webm|mov)(\?|$)/i.test(String(a?.url)) ? 'video' : /\.pdf(\?|$)/i.test(String(a?.url)) ? 'file' : 'image')
  const now = (Array.isArray(attachments) ? attachments : []).filter(ok).slice(0, 4)
  const earlier = (Array.isArray(media) ? media : []).filter(ok).filter((m) => !now.some((a) => a.url === m.url)).slice(-30)
  if (!now.length && !earlier.length) return ''
  const line = (a, i) => `- ${KIND[kind(a)]} ${i + 1}${a.name ? ` "${clip(a.name, 80)}"` : ''}: ${a.url}`
  return [
    now.length ? `Files she attached to this request (already uploaded and public; use the exact url):\n${now.map(line).join('\n')}` : '',
    earlier.length ? `Files she uploaded earlier (her uploads library, newest last; she may refer to one by name or as "the video I uploaded"):\n${earlier.map(line).join('\n')}` : '',
    `To show a video use <video src="url" controls playsInline preload="metadata" className="..."> (for a background or decorative video: autoPlay muted loop playsInline, no controls). Give it the site's look and an aria-label in Hebrew. A PDF: a link or button (target="_blank" rel="noopener noreferrer"). A picture: <img> with a Hebrew alt.
SIZE: follow her words exactly. "על כל המסך" / "מסך מלא" (full screen) = the whole width AND the height of the screen: className="block h-screen w-full object-cover" (inside a page with side padding, break out of it so it really spans edge to edge, e.g. a wrapper with "relative left-1/2 w-screen -translate-x-1/2"). "לרוחב מלא" / "על כל הרוחב" (full width) = edge to edge with no max-width. Never add a max-width or a frame she did not ask for. On phones nothing may be wider than the screen: rows of pictures must be able to shrink (min-w-0, flex-1 or a grid), no fixed pixel widths. VIDEOS: browsers only autoplay muted video, so a video that starts by itself must be muted, and must get a visible sound on/off button (unless she asked for no sound); a video with controls needs no muted.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

/**
 * One round of the code agent (fits within the server's time limit). The conversation state goes back
 * to the browser and returns with the next round, until the agent finishes and the change is committed.
 */
export async function codeAgentStep({ request, history, screen, route, attachments, media, notes, buildErrors, state }) {
  const deadline = Date.now() + 95000
  const source = await loadSource()
  let { messages, changed = {}, originals = {} } = state && Array.isArray(state.messages) ? state : {}
  if (!messages) {
    const ask = clip(request, 12000).trim()
    if (!ask) throw new HttpError(400, 'כתבו מה לשנות')
    const uploads = describeUploads(attachments, media)
    const saved = describeNotes(notes)
    messages = [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: [
          route ? `She is on: ${clip(route, 120)}` : '',
          Array.isArray(screen) && screen.length ? `Texts on her screen: ${screen.slice(0, 60).map((t) => clip(t, 120)).join(' | ')}` : '',
          uploads,
          saved,
          Array.isArray(history) && history.length ? `Conversation so far:\n${history.slice(-12).map((t) => `${t.role === 'assistant' ? 'Agent' : 'Admin'}: ${clip(t.text, 3000)}`).join('\n')}` : '',
          `Her request: ${ask}`,
          Array.isArray(buildErrors) && buildErrors.length
            ? `IMPORTANT: a first attempt at this request did not build, so it was not published. The build said:\n${buildErrors.slice(0, 20).map((e) => clip(e, 300)).join('\n')}\nMake the change again, correctly, avoiding these errors.`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
    ]
  }
  const activity = []
  for (let round = 0; round < 12 && Date.now() < deadline - 10000; round++) {
    if (messages.length > 80) throw new HttpError(422, 'השינוי מסובך מדי לסוכן, נסו לחלק אותו לבקשות קטנות')
    const reply = await chat(messages, deadline)
    if (!reply) break
    const calls = reply.tool_calls || []
    messages.push({ role: 'assistant', content: reply.content || null, tool_calls: calls.length ? calls : undefined })
    if (!calls.length) {
      messages.push({ role: 'user', content: 'Use the tools; call finish when done.' })
      continue
    }
    for (const call of calls) {
      let args = {}
      try {
        args = JSON.parse(call.function?.arguments || '{}')
      } catch {
        // bad arguments: reported back
      }
      if (call.function?.name === 'finish') {
        const paths = Object.keys(changed)
        if (!paths.length) return { done: true, committed: false, summary: clip(args.summary, 600) || 'לא שיניתי כלום', activity }
        // The build runs strict tsc: syntax errors and leftovers (an import or function nothing uses) fail it.
        const broken = paths.flatMap((p) => syntaxProblems(p, changed[p]))
        const leftovers = paths.flatMap((p) => unusedNames(p, changed[p]))
        const checks = Number(state?.checks || 0)
        if ((broken.length || leftovers.length) && checks < 3) {
          state = { ...(state || {}), checks: checks + 1 }
          activity.push('בודק שהקוד תקין ומתקן')
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: `Not finished — the build would fail:\n${[...broken.map((e) => `syntax: ${e}`), ...leftovers.map((e) => `declared but never used: ${e}`)].join('\n')}\nFix these (read the lines again), then call finish again.`,
          })
          continue
        }
        if (broken.length) throw new HttpError(422, 'לא הצלחתי לכתוב את השינוי בלי שגיאות בקוד, נסו לנסח את הבקשה אחרת')
        const message = `Site agent: ${clip(args.commitMessage, 120) || 'change requested by the admin'}\n\nRequested in the admin's site agent: ${clip(request, 400)}`
        const sha = await commitToTestBranch(changed, originals, message)
        return { done: true, committed: true, sha, files: paths, summary: clip(args.summary, 600) || 'שיניתי את הקוד', activity }
      }
      const [result, line] = runTool(call.function?.name, args, source.files, changed, originals)
      if (line) activity.push(line)
      messages.push({ role: 'tool', tool_call_id: call.id, content: clip(result, 40000) })
    }
  }
  return { done: false, state: { messages, changed, originals, checks: Number(state?.checks || 0) }, activity }
}

export const testBranch = (sha) => `site-agent/${String(sha).slice(0, 12)}`

/**
 * Commits the agent's files on top of the live code, on a separate test branch (Vercel builds it).
 * Refused if one of the files changed since the agent read it.
 */
async function commitToTestBranch(changed, originals, message) {
  const source = await loadSource()
  for (const path of Object.keys(changed)) {
    if (!EDITABLE.test(path)) throw new HttpError(400, 'קובץ שאסור לשנות')
    if ((source.files.get(path) ?? null) !== (originals[path] ?? null)) throw new HttpError(409, 'הקוד השתנה בזמן שהסוכן עבד, נסו שוב')
  }
  const sha = await createCommit(source.sha, Object.entries(changed).map(([path, content]) => ({ path, content })), message)
  await gh(`/repos/${repo()}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${testBranch(sha)}`, sha } })
  return sha
}

/**
 * A change that built on its test branch goes live: the main branch moves to it. If the live code moved
 * meanwhile (another change), the same files are applied on top of it, unless one of them changed too.
 */
export async function publishCodeChange(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new HttpError(400, 'מזהה שינוי לא תקין')
  const { state } = await codeChangeStatus(sha)
  if (state !== 'success') throw new HttpError(409, 'השינוי עוד לא עבר את הבדיקה')
  const commit = await gh(`/repos/${repo()}/commits/${sha}`)
  const parent = commit.parents?.[0]?.sha
  const head = await headSha()
  let live = sha
  if (head === sha) live = sha
  else if (head === parent) await gh(`/repos/${repo()}/git/refs/heads/${branch()}`, { method: 'PATCH', body: { sha, force: false } })
  else {
    const changes = []
    for (const f of commit.files || []) {
      if (!EDITABLE.test(f.filename)) throw new HttpError(400, 'השינוי נוגע בקבצים שאסור לשנות')
      const path = encodeURIComponent(f.filename).replace(/%2F/g, '/')
      const [atHead, atParent] = await Promise.all([gh(`/repos/${repo()}/contents/${path}?ref=${head}`).catch(() => null), gh(`/repos/${repo()}/contents/${path}?ref=${parent}`).catch(() => null)])
      if ((atHead?.sha || null) !== (atParent?.sha || null)) throw new HttpError(409, 'בינתיים השתנה אותו חלק באתר, נסו לבקש את השינוי שוב')
      if (f.status === 'removed') changes.push({ path: f.filename, content: null })
      else {
        const after = await gh(`/repos/${repo()}/contents/${path}?ref=${sha}`)
        changes.push({ path: f.filename, content: Buffer.from(after.content, 'base64').toString('utf8') })
      }
    }
    live = await commitFiles(head, changes, commit.commit?.message || 'Site agent change')
  }
  cache = null
  await discardCodeChange(sha).catch(() => undefined)
  return { sha: live }
}

/** A change that did not build (or that she cancelled before it went live): its test branch is removed. */
export async function discardCodeChange(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new HttpError(400, 'מזהה שינוי לא תקין')
  // Best effort: a branch that is already gone is fine.
  await gh(`/repos/${repo()}/git/refs/heads/${testBranch(sha)}`, { method: 'DELETE' }).catch(() => undefined)
  return { ok: true }
}

async function createCommit(baseSha, changes, message) {
  const base = await gh(`/repos/${repo()}/git/commits/${baseSha}`)
  const tree = await gh(`/repos/${repo()}/git/trees`, {
    method: 'POST',
    body: {
      base_tree: base.tree.sha,
      tree: changes.map(({ path, content }) =>
        content === null ? { path, mode: '100644', type: 'blob', sha: null } : { path, mode: '100644', type: 'blob', content },
      ),
    },
  })
  const commit = await gh(`/repos/${repo()}/git/commits`, { method: 'POST', body: { message, tree: tree.sha, parents: [baseSha] } })
  return commit.sha
}

/** One commit on top of the live code (refused if it moved meanwhile). */
async function commitFiles(baseSha, changes, message) {
  const sha = await createCommit(baseSha, changes, message)
  await gh(`/repos/${repo()}/git/refs/heads/${branch()}`, { method: 'PATCH', body: { sha, force: false } })
  cache = null
  return sha
}

/** Build state of a change on Vercel: pending, success or failure. */
export async function codeChangeStatus(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new HttpError(400, 'מזהה שינוי לא תקין')
  const status = await gh(`/repos/${repo()}/commits/${sha}/status`)
  const vercel = (status.statuses || []).find((s) => /vercel/i.test(s.context))
  const raw = vercel?.state || 'pending'
  const state = raw === 'success' ? 'success' : raw === 'failure' || raw === 'error' ? 'failure' : 'pending'
  return state === 'failure' ? { state, errors: await buildErrors(vercel?.target_url) } : { state }
}

/** The build's error lines from Vercel (needs VERCEL_TOKEN), so the agent can fix its own mistake. */
async function buildErrors(targetUrl) {
  const token = process.env.VERCEL_TOKEN
  const id = /\/([A-Za-z0-9]{20,})\/?$/.exec(String(targetUrl || ''))?.[1]
  if (!token || !id) return []
  try {
    const team = process.env.VERCEL_TEAM_ID ? `?teamId=${process.env.VERCEL_TEAM_ID}` : ''
    const res = await fetch(`https://api.vercel.com/v3/deployments/dpl_${id}/events${team}${team ? '&' : '?'}limit=-1`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
    if (!res.ok) return []
    const events = await res.json()
    return (Array.isArray(events) ? events : [])
      .map((e) => String(e?.payload?.text ?? e?.text ?? ''))
      .filter((t) => /error|failed|TS\d{4}/i.test(t) && !/npm (warn|notice)/i.test(t))
      .slice(0, 20)
  } catch {
    return []
  }
}

/** Undo: puts back the files exactly as they were before that change. */
export async function undoCodeChange(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new HttpError(400, 'מזהה שינוי לא תקין')
  const commit = await gh(`/repos/${repo()}/commits/${sha}`)
  const parent = commit.parents?.[0]?.sha
  if (!parent) throw new HttpError(400, 'אי אפשר לבטל את השינוי הזה')
  const head = await headSha()
  const changes = []
  for (const f of commit.files || []) {
    if (!EDITABLE.test(f.filename)) throw new HttpError(400, 'השינוי נוגע בקבצים שהסוכן לא מבטל')
    // A file changed again since then is not overwritten.
    const now = await gh(`/repos/${repo()}/contents/${encodeURIComponent(f.filename).replace(/%2F/g, '/')}?ref=${head}`).catch(() => null)
    const then = await gh(`/repos/${repo()}/contents/${encodeURIComponent(f.filename).replace(/%2F/g, '/')}?ref=${sha}`).catch(() => null)
    if ((now?.sha || null) !== (then?.sha || null)) throw new HttpError(409, 'הקובץ השתנה שוב מאז, אי אפשר לבטל אוטומטית')
    if (f.status === 'added') changes.push({ path: f.filename, content: null })
    else {
      const before = await gh(`/repos/${repo()}/contents/${encodeURIComponent(f.filename).replace(/%2F/g, '/')}?ref=${parent}`)
      changes.push({ path: f.filename, content: Buffer.from(before.content, 'base64').toString('utf8') })
    }
  }
  const undoSha = await commitFiles(head, changes, `Site agent: undo ${sha.slice(0, 7)}\n\n${clip(commit.commit?.message, 300)}`)
  return { sha: undoSha }
}
