import { getAdmin } from './supabaseAdmin.js'

/**
 * History of significant admin changes (admin_change_log): what changed, by whom,
 * and the data before the change so it can be restored. Logging never blocks
 * the action itself (e.g. before the table exists).
 */
export async function logChange(req, { entityId, action, summary = '', before = null, after = null }) {
  try {
    await getAdmin()
      .from('admin_change_log')
      .insert({ entity_id: entityId, action, summary: String(summary).slice(0, 500), before, after, actor: req?.user?.email || '' })
  } catch {
    // ignore
  }
}
