import { randomUUID } from 'node:crypto'
import { HttpError } from './http.js'

const key = 'studio_builder_v1'
const conflict = () => new HttpError(409, 'הסטודיו עודכן במכשיר אחר. יש לטעון את הגרסה האחרונה לפני שמירה.')

export function validateWorkspace(input) {
  const { revision, workspace } = input ?? {}
  if (
    typeof revision !== 'string' ||
    revision.length > 64 ||
    workspace?.version !== 1 ||
    !Array.isArray(workspace.boards) ||
    !workspace.boards.length ||
    typeof workspace.reviews !== 'object' ||
    !workspace.reviews ||
    Array.isArray(workspace.reviews) ||
    workspace.boards.some(
      (b) =>
        !b?.id ||
        typeof b.id !== 'string' ||
        typeof b.name !== 'string' ||
        !Array.isArray(b.pieces) ||
        !Array.isArray(b.options) ||
        !Array.isArray(b.assets),
    )
  ) {
    throw new HttpError(400, 'מבנה סטודיו לא תקין')
  }
  if (Buffer.byteLength(JSON.stringify(workspace)) > 1800000)
    throw new HttpError(413, 'הסטודיו מלא. יש לצמצם את מספר הגרסאות.')
}

export async function readBuilder(db) {
  const { data, error } = await db.from('app_settings').select('value').eq('key', key).maybeSingle()
  if (error) throw error
  return data?.value ?? { revision: '', workspace: null }
}

// Compare and swap in Postgres, including competing first saves. Never touch
// the product store or a published package when saving a working board.
export async function writeBuilder(db, input) {
  validateWorkspace(input)
  const { workspace, revision } = input
  const value = { workspace, revision: randomUUID() }
  const row = { value, updated_at: new Date().toISOString() }
  const table = db.from('app_settings')
  const query = revision
    ? table.update(row).eq('key', key).eq('value->>revision', revision)
    : table.insert({ ...row, key })
  const { data, error } = await query.select('key').maybeSingle()
  if (error?.code === '23505') throw conflict()
  if (error) throw error
  if (!data) throw conflict()
  return { revision: value.revision }
}

export function studioPreferences(input) {
  const { landing, width, suppliers, minRating } = input || {}
  if (!['home','review','library','board','options','production'].includes(landing) ||
      !Number.isInteger(width) || width < 50 || width > 3000 ||
      typeof suppliers !== 'string' || suppliers.length > 600 ||
      !Number.isFinite(minRating) || minRating < 0 || minRating > 5) {
    throw new HttpError(400, 'יש לבדוק את הגדרות הסטודיו')
  }
  return { landing, width, suppliers: suppliers.trim(), minRating }
}
