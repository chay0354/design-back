import { HttpError } from './http.js'
import { geminiConfigured, geminiJson } from './gemini.js'

/**
 * The code agent: when a change cannot be made with texts, images or styling (remove an icon, change
 * the admin panel, move or add things…), the site agent changes the site's real code, the way a
 * developer would. It reads the site's source from GitHub, picks the files that matter, writes exact
 * search-and-replace edits, and commits them to the site's main branch. Vercel then builds and
 * publishes the site; a build that fails never reaches visitors (and is undone), and every change
 * can be undone with one click.
 *
 * Needs GITHUB_TOKEN (fine-grained, the site repository only: Contents read/write, Commit statuses read).
 */

const API = 'https://api.github.com'
const repo = () => process.env.CODE_AGENT_REPO || 'chay0354/design-front'
const branch = () => process.env.CODE_AGENT_BRANCH || 'main'
export const codeAgentConfigured = () => Boolean(process.env.GITHUB_TOKEN)

/** Only the site's own source files may be read and changed. */
export const EDITABLE = /^src\/.+\.(tsx?|css)$/
const MAX_FILES = 6
const MAX_EDITS = 30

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

const RULES = `The site: "Petite Dreams", a Hebrew (RTL) kids'-room design service. React 19 + TypeScript (strict) + Vite + Tailwind CSS v4 + react-router + lucide-react icons. Admin panel: src/pages/AdminPage.tsx (tabs) and src/components/admin/*. Public pages: src/pages/*. Shared parts: src/components/*.
Editable texts that the admin changed are stored in the database and shown by <EditableText k="..."> — the text inside it in the code is only the default.
The project must still compile with "tsc" (strict): remove imports you stop using, keep types right. Do not touch tests, configuration, payments, authentication or data-saving logic unless she asked exactly for that.`

/** Step 1: which files to read. */
export async function planCodeChange({ request, history, screen, route }) {
  if (!geminiConfigured()) throw new HttpError(503, 'מפתח ה-AI לא מוגדר בשרת')
  const ask = clip(request, 2000).trim()
  if (!ask) throw new HttpError(400, 'כתבו מה לשנות')
  const { files } = await loadSource()
  const screenTexts = (Array.isArray(screen) ? screen : []).slice(0, 120).map((t) => clip(t, 200))
  const hits = searchSource(files, phrasesOf(ask, ...(Array.isArray(history) ? history.map((h) => h?.text) : [])).concat(screenTexts.filter((t) => ask.includes(t) || t.length > 12).slice(0, 40)))
  const prompt = `${RULES}

The site owner (a designer, not a developer) asked for a change that needs the site's code to change. Choose the files to read (at most ${MAX_FILES}) to make exactly this change.
${route ? `She is on: ${clip(route, 120)}` : ''}
Texts on the screen she is looking at:
${screenTexts.slice(0, 80).map((t) => `- ${t}`).join('\n') || '(unknown)'}

Files that contain words from her request or her screen (path — matching lines):
${hits.map((h) => `- ${h.path}\n    ${h.lines.join('\n    ')}`).join('\n') || '(none)'}

All source files:
${[...files.keys()].map((p) => `${p} (${files.get(p).length} chars)`).join('\n')}

${Array.isArray(history) && history.length ? `Conversation so far:\n${history.slice(-6).map((t) => `${t.role === 'assistant' ? 'Agent' : 'Admin'}: ${clip(t.text, 400)}`).join('\n')}\n` : ''}
Her request: ${ask}

Answer JSON: {"files":["src/..."]}`
  const answer = await geminiJson([{ text: prompt }], { timeoutMs: 60000, kind: 'reasoning' })
  const chosen = (Array.isArray(answer?.files) ? answer.files : []).map(String).filter((p) => files.has(p))
  const picked = [...new Set([...chosen, ...hits.slice(0, 2).map((h) => h.path)])].slice(0, MAX_FILES)
  if (!picked.length) throw new HttpError(422, 'לא מצאתי איפה בקוד נמצא מה שביקשת, נסו לתאר אחרת')
  return { files: picked }
}

/** Step 2: the edits, checked and committed. */
export async function makeCodeChange({ request, history, files: wantedFiles, screen, route, attachments }) {
  if (!geminiConfigured()) throw new HttpError(503, 'מפתח ה-AI לא מוגדר בשרת')
  const ask = clip(request, 2000).trim()
  const source = await loadSource()
  const paths = (Array.isArray(wantedFiles) ? wantedFiles : []).map(String).filter((p) => source.files.has(p)).slice(0, MAX_FILES)
  if (!paths.length) throw new HttpError(400, 'לא נבחרו קבצים')
  const pictures = (Array.isArray(attachments) ? attachments : []).slice(0, 4).filter((a) => /^https:\/\/\S+$/.test(String(a?.url || '')))

  const basePrompt = `${RULES}

You are the site's developer. The site owner (a designer, not a developer) asked for a change; make it in the code below, exactly and only what she asked, keeping the site's style (colors, fonts, spacing) consistent.
${route ? `She is on: ${clip(route, 120)}` : ''}
${Array.isArray(screen) && screen.length ? `Texts on her screen: ${screen.slice(0, 60).map((t) => clip(t, 120)).join(' | ')}` : ''}
${pictures.length ? `Pictures she attached (already uploaded; use the url if the picture should appear on the site):\n${pictures.map((p, i) => `- picture ${i + 1}: ${p.url}`).join('\n')}` : ''}

Write the change as exact search-and-replace edits. Each "find" must be copied character-for-character from the file (including indentation) and appear exactly once in it; keep each "find" short but unique (a few lines). To create a new file use {"path":"src/...","create":true,"replace":"whole file"}.

${paths.map((p) => `=== FILE ${p} ===\n${source.files.get(p)}`).join('\n\n')}

${Array.isArray(history) && history.length ? `Conversation so far:\n${history.slice(-6).map((t) => `${t.role === 'assistant' ? 'Agent' : 'Admin'}: ${clip(t.text, 400)}`).join('\n')}\n` : ''}
Her request: ${ask}

If it truly cannot be done in these files, return no edits and say why in the summary.
Answer JSON: {"edits":[{"path":"src/...","find":"...","replace":"..."}],"summary":"one or two short Hebrew sentences: what you changed, in plain words (no code)","commitMessage":"short English description"}`

  let answer = await geminiJson([{ text: basePrompt }], { timeoutMs: 100000, kind: 'reasoning' })
  let edits = (Array.isArray(answer?.edits) ? answer.edits : []).slice(0, MAX_EDITS)
  if (!edits.length) return { committed: false, summary: clip(answer?.summary, 600) || 'לא מצאתי דרך לעשות את זה בקוד, נסו לנסח אחרת' }
  let { changed, problems } = applyEdits(source.files, edits)
  if (problems.length) {
    // One more try with the exact problems.
    answer = await geminiJson(
      [{ text: `${basePrompt}\n\nYour previous edits could not be applied:\n${problems.join('\n')}\nPrevious edits: ${clip(JSON.stringify(edits), 8000)}\nReturn the full corrected list of edits.` }],
      { timeoutMs: 100000, kind: 'reasoning' },
    )
    edits = (Array.isArray(answer?.edits) ? answer.edits : []).slice(0, MAX_EDITS)
    ;({ changed, problems } = applyEdits(source.files, edits))
    if (problems.length || !changed.size) throw new HttpError(422, 'לא הצלחתי לערוך את הקוד בצורה בטוחה, נסו לנסח את הבקשה אחרת')
  }

  const message = `Site agent: ${clip(answer?.commitMessage, 120) || 'change requested by the admin'}\n\nRequested in the admin's site agent: ${clip(ask, 400)}`
  const sha = await commitFiles(source.sha, [...changed].map(([path, content]) => ({ path, content })), message)
  return { committed: true, sha, files: [...changed.keys()], summary: clip(answer?.summary, 600) || 'שיניתי את הקוד' }
}

/** One commit on top of the branch head (refused if the head moved meanwhile). */
async function commitFiles(baseSha, changes, message) {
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
  await gh(`/repos/${repo()}/git/refs/heads/${branch()}`, { method: 'PATCH', body: { sha: commit.sha, force: false } })
  cache = null
  return commit.sha
}

/** Build state of a change on Vercel: pending, success or failure. */
export async function codeChangeStatus(sha) {
  if (!/^[0-9a-f]{40}$/.test(String(sha))) throw new HttpError(400, 'מזהה שינוי לא תקין')
  const status = await gh(`/repos/${repo()}/commits/${sha}/status`)
  const vercel = (status.statuses || []).find((s) => /vercel/i.test(s.context))
  const state = vercel?.state || 'pending'
  return { state: state === 'success' ? 'success' : state === 'failure' || state === 'error' ? 'failure' : 'pending' }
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
