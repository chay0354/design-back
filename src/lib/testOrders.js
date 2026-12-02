import { getAdmin } from './supabaseAdmin.js'

/**
 * Test orders (marked in admin › הזמנות) are left out of sales, revenue,
 * statistics and influencer commissions. Reading them never fails: before the
 * is_test column exists there are simply no test orders.
 */
export async function testOrderIds() {
  try {
    const { data, error } = await getAdmin().from('orders').select('id').eq('is_test', true)
    if (error) return new Set()
    return new Set((data || []).map((row) => row.id))
  } catch {
    return new Set()
  }
}

/** The orders without the test ones. */
export async function withoutTestOrders(orders) {
  const ids = await testOrderIds()
  return ids.size ? orders.filter((order) => !ids.has(order.id)) : orders
}
