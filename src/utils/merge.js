// 合併列印：團主手動把同一戶的幾筆訂單合併，只影響列印（出貨單一張、代收一行）與出貨日；
// 訂單本身（商品、金額、編號、統計）都不變。資料存在 orders.merge_group（同一組的代號相同）
import { needsShip } from './shipping'

const shipped = (o) => o.status === 'shipped'

// 這筆訂單能不能參與合併：沒取消、沒出貨、不是宅配
export const canMerge = (o) => o.status !== 'cancelled' && !shipped(o) && !needsShip(o)

// 兩筆能不能合在一起：同社區（含子社區）、付款方式與付款狀態相同
export const sameKind = (a, b) =>
  a.community_id === b.community_id &&
  (a.sub_community || '') === (b.sub_community || '') &&
  a.payment_method === b.payment_method &&
  (a.payment_status || 'unpaid') === (b.payment_status || 'unpaid')

// 一組合併為什麼不成立（空字串＝成立）
function problemOf(list) {
  if (list.length < 2) return '合併的其他訂單已取消'
  if (list.some(needsShip)) return '有訂單改成宅配'
  const [a] = list
  if (list.some((o) => o.community_id !== a.community_id || (o.sub_community || '') !== (a.sub_community || ''))) return '社區不同'
  if (list.some((o) => o.payment_method !== a.payment_method)) return '付款方式不同'
  if (list.some((o) => (o.payment_status || 'unpaid') !== (a.payment_status || 'unpaid'))) return '付款狀態不同'
  if (list.some((o) => shipped(o) !== shipped(a))) return '出貨狀態不同'
  return ''
}

const byDate = (a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.id.localeCompare(b.id)

// 整理所有合併組：Map(訂單 id → { group, members, valid, problem, date, lead })
// date：較早的出貨日（整組都在這天出貨）；lead：組內第一筆（列印時代表這組）
export function mergeIndex(orders) {
  const groups = new Map()
  for (const o of orders) if (o.merge_group) (groups.get(o.merge_group) || groups.set(o.merge_group, []).get(o.merge_group)).push(o)
  const index = new Map()
  for (const [group, all] of groups) {
    const members = all.filter((o) => o.status !== 'cancelled').sort(byDate)
    const problem = problemOf(members)
    const info = { group, members, valid: !problem, problem, date: members[0]?.delivery_date, lead: members[0]?.id }
    for (const o of all) index.set(o.id, info)
  }
  return index
}
