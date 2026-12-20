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

async function rawBuilder(db) {
  const { data, error } = await db.from('app_settings').select('value').eq('key', key).maybeSingle()
  if (error) throw error
  return data?.value ?? { revision: '', workspace: null }
}
export async function readBuilder(db) {
  const {workspace,revision}=await rawBuilder(db)
  return {workspace,revision}
}
export async function builderHistory(db) {
  const value=await rawBuilder(db)
  return (Array.isArray(value.history)?value.history:[]).map(({at,revision,workspace})=>({at,revision,workspace}))
}

// Compare and swap in Postgres, including competing first saves. Never touch
// the product store or a published package when saving a working board.
export async function writeBuilder(db, input) {
  validateWorkspace(input)
  const { workspace, revision } = input
  const current=await rawBuilder(db)
  if(current.revision!==revision)throw conflict()
  // Persist bounded, recoverable versions atomically with the working document.
  // Do not record identical saves or snapshots too large for the history budget.
  const old=Array.isArray(current.history)?current.history:[]
  const history= current.workspace && JSON.stringify(current.workspace)!==JSON.stringify(workspace)
    ? [{at:new Date().toISOString(),revision:current.revision,workspace:current.workspace},...old].slice(0,12) : old
  while(history.length && Buffer.byteLength(JSON.stringify(history))>500000)history.pop()
  const value = { workspace, revision: randomUUID(), history }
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
  const result={landing,width,suppliers:suppliers.trim(),minRating}
  if(input.rules!==undefined){
    if(!input.rules||typeof input.rules!=='object'||Array.isArray(input.rules)||Object.keys(input.rules).length>20)throw new HttpError(400,'ספי קטגוריה לא תקינים')
    result.rules={}
    for(const [category,rule] of Object.entries(input.rules)){
      if(category.length>60||!rule||!Number.isFinite(rule.rating)||rule.rating<0||rule.rating>5||!Number.isInteger(rule.purchases)||rule.purchases<0||rule.purchases>1000000||!Number.isInteger(rule.width)||rule.width<0||rule.width>3000)throw new HttpError(400,'ספי קטגוריה לא תקינים')
      result.rules[category]={rating:rule.rating,purchases:rule.purchases,width:rule.width}
    }
  }
  return result
}
