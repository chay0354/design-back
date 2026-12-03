import { fetchAll } from './supabaseAdmin.js'
import { withoutTestOrders } from './testOrders.js'
import { versionForPackageId } from './themeProducts.js'

/** Paid purchases per package id, and per theme list (all colors and wall types of the theme). */
export async function purchaseCounts() {
  const counts = new Map()
  try {
    const orders = await withoutTestOrders(await fetchAll('orders', (q) => q.select('id').eq('status', 'paid')))
    const ids = orders.map((o) => o.id)
    for (let i = 0; i < ids.length; i += 200) {
      const items = await fetchAll('order_items', (q) => q.select('package_id').in('order_id', ids.slice(i, i + 200)))
      for (const { package_id: packageId } of items) {
        counts.set(packageId, (counts.get(packageId) || 0) + 1)
        const version = versionForPackageId(packageId)
        if (version) {
          counts.set(version.rowId, (counts.get(version.rowId) || 0) + 1)
          // Age-wide products appear in every package of the age group, so its purchases count for them too.
          const ageRow = `age-shared:${version.ageId}`
          counts.set(ageRow, (counts.get(ageRow) || 0) + 1)
        }
      }
    }
  } catch {
    // Without purchase data the list is still useful, just not prioritised.
  }
  return counts
}
