/**
 * Order pricing. The server is the only place prices are decided — the browser
 * shows a quote from here and can never send its own amounts.
 *
 * Rules:
 * - First room: full room price. Every additional room in the same order: 15% off.
 * - A new design for a room the customer already owns ("upgrade", My next room): 10% off.
 * - A real additional room for a returning customer (a later order): 5% off.
 * - Only one of these per room — the largest that applies, never combined.
 * - A gift voucher pays for whole packages, starting with the most expensive rooms.
 * - A coupon is never added on top of another discount: on each paid room the
 *   customer gets whichever is larger, the extra-room discount or the coupon.
 *   A Petite Friends code (5%, first purchase) works the same way.
 * - A Petite Friends reward (15%) goes to one package each, only where it is
 *   larger than the discount already there; otherwise it stays for next time.
 */

export const DEFAULT_ROOM_PRICE = 540
export const EXTRA_ROOM_DISCOUNT_PERCENT = 15
export const UPGRADE_DISCOUNT_PERCENT = 10
export const RETURNING_ROOM_DISCOUNT_PERCENT = 5

const round2 = (value) => Math.round(value * 100) / 100

export function listPriceForRoom(roomPrice, roomIndex) {
  return roomIndex === 0 ? roomPrice : Math.round(roomPrice * (1 - EXTRA_ROOM_DISCOUNT_PERCENT / 100))
}

/**
 * @param {object} input
 * @param {number} input.roomCount
 * @param {number} [input.roomPrice]
 * @param {number} [input.couponPercent]  0 when no coupon
 * @param {number} [input.voucherPackages] packages still available on the voucher
 * @param {number[]} [input.upgradeIndexes] rooms that replace a package the customer already owns
 * @param {boolean} [input.returningCustomer] the customer already bought a package before
 * @param {'coupon'|'friend'} [input.codeKind] what the code behind couponPercent is
 * @param {number} [input.rewards] Petite Friends rewards waiting for this customer
 */
export function quoteOrder({
  roomCount,
  roomPrice = DEFAULT_ROOM_PRICE,
  couponPercent = 0,
  voucherPackages = 0,
  upgradeIndexes = [],
  returningCustomer = false,
  codeKind = 'coupon',
  rewards = 0,
  rewardPercent = 0,
}) {
  if (!Number.isInteger(roomCount) || roomCount < 1) throw new Error('roomCount must be a positive integer')
  const upgrades = new Set(upgradeIndexes)

  const items = Array.from({ length: roomCount }, (_, index) => {
    const fullPrice = roomPrice
    const upgrade = upgrades.has(index)
    const options = [
      { kind: 'sibling', percent: index > 0 ? EXTRA_ROOM_DISCOUNT_PERCENT : 0 },
      { kind: 'upgrade', percent: upgrade ? UPGRADE_DISCOUNT_PERCENT : 0 },
      { kind: 'returning', percent: returningCustomer && !upgrade ? RETURNING_ROOM_DISCOUNT_PERCENT : 0 },
    ].sort((a, b) => b.percent - a.percent)
    const chosen = options[0]
    const extraRoomPrice = chosen.percent ? Math.round(roomPrice * (1 - chosen.percent / 100)) : roomPrice
    return { index, fullPrice, extraRoomPrice, upgrade, kind: chosen.percent ? chosen.kind : '' }
  })

  // Vouchers cover whole packages; give the customer the most valuable rooms first.
  const voucherOrder = [...items].sort((a, b) => b.extraRoomPrice - a.extraRoomPrice)
  const coveredByVoucher = new Set(
    voucherOrder.slice(0, Math.max(0, Math.min(voucherPackages, roomCount))).map((item) => item.index),
  )

  const lines = items.map((item) => {
    if (coveredByVoucher.has(item.index)) {
      return {
        index: item.index,
        listPrice: item.fullPrice,
        discountType: 'voucher',
        discountAmount: item.fullPrice,
        price: 0,
        paidByVoucher: true,
      }
    }

    const couponPrice = couponPercent > 0 ? round2(item.fullPrice * (1 - couponPercent / 100)) : item.fullPrice
    const best = Math.min(couponPrice, item.extraRoomPrice)
    let discountType = ''
    if (best < item.fullPrice) {
      if (couponPercent > 0 && couponPrice <= item.extraRoomPrice) discountType = codeKind
      else discountType = item.kind || 'sibling'
    }
    return {
      index: item.index,
      listPrice: item.fullPrice,
      discountType,
      discountAmount: round2(item.fullPrice - best),
      price: round2(best),
      paidByVoucher: false,
    }
  })

  let rewardsUsed = 0
  if (rewards > 0 && rewardPercent > 0) {
    const gain = (line) => line.price - Math.round(line.listPrice * (1 - rewardPercent / 100))
    for (const line of lines.filter((l) => !l.paidByVoucher && gain(l) > 0).sort((a, b) => gain(b) - gain(a)).slice(0, rewards)) {
      line.price = Math.round(line.listPrice * (1 - rewardPercent / 100))
      line.discountAmount = round2(line.listPrice - line.price)
      line.discountType = 'friend_reward'
      rewardsUsed += 1
    }
  }

  const subtotal = round2(lines.reduce((sum, line) => sum + line.listPrice, 0))
  const total = round2(lines.reduce((sum, line) => sum + line.price, 0))
  const couponSavings = round2(
    lines.filter((line) => line.discountType === codeKind).reduce((sum, line) => sum + line.discountAmount, 0),
  )

  return {
    lines,
    subtotal,
    discountTotal: round2(subtotal - total),
    total,
    couponApplied: couponPercent > 0 && lines.some((line) => line.discountType === codeKind),
    couponSavings,
    rewardsUsed,
    voucherPackagesUsed: coveredByVoucher.size,
  }
}

/** Default gift voucher price: same as buying that many rooms in one order. */
export function defaultVoucherPrice(packagesCount, roomPrice = DEFAULT_ROOM_PRICE) {
  let total = 0
  for (let i = 0; i < packagesCount; i += 1) total += listPriceForRoom(roomPrice, i)
  return total
}

export function commissionFor(total, commissionPercent) {
  return round2((Number(total) || 0) * ((Number(commissionPercent) || 0) / 100))
}
