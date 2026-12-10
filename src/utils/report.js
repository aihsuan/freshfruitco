// 營運報表計算：只算「已出貨」的訂單（預購制，賣出多少算多少，不計庫存成本）
// 淨利 = 商品總營收 − 商品總成本 − 手續費 − 其他開支
import { LINEPAY_FEE_RATE } from '../config/pricing'

// 一項商品的單位成本：優先用出貨當時存下的成本；當時沒填才用目前的成本；都沒有回傳 null
export function unitCost(order, item, currentCost) {
  const c = order.item_costs?.[item.product_id] ?? currentCost(item.product_id)
  return c === null || c === undefined || c === '' ? null : Number(c)
}

export const payFee = (o) =>
  o.payment_method === 'linepay' && o.payment_status === 'paid' ? Math.round(o.total * LINEPAY_FEE_RATE) : 0

// orders：該月已出貨的訂單；expenses：該月開支；currentCost(id)：商品目前成本
export function summarize(orders, expenses, currentCost) {
  const r = { orders: orders.length, revenue: 0, cost: 0, fee: 0, shipping: 0, received: 0, due: 0, missing: new Map() }
  for (const o of orders) {
    r.fee += payFee(o)
    r.shipping += o.shipping_fee || 0
    if (o.payment_status === 'paid') r.received += o.total
    else r.due += o.total
    for (const i of o.items) {
      const amount = i.price * i.qty
      const c = unitCost(o, i, currentCost)
      r.revenue += amount
      if (c === null) r.missing.set(i.product_id, { name: i.name, amount: (r.missing.get(i.product_id)?.amount || 0) + amount })
      else r.cost += c * i.qty
    }
  }
  r.cost = Math.round(r.cost)
  r.gross = r.revenue - r.cost
  r.expense = expenses.reduce((n, e) => n + e.amount, 0)
  r.net = r.gross - r.fee - r.expense
  return r
}

// 排行：keyOf(order, item) → 分組名稱。依毛利由高到低；有商品缺成本的組別 gross 為 null，排最後
export function breakdown(orders, currentCost, keyOf) {
  const map = new Map()
  for (const o of orders)
    for (const i of o.items) {
      const { key, label } = keyOf(o, i)
      const row = map.get(key) || { key, label, qty: 0, revenue: 0, cost: 0, unknown: false }
      const c = unitCost(o, i, currentCost)
      row.qty += i.qty
      row.revenue += i.price * i.qty
      if (c === null) row.unknown = true
      else row.cost += c * i.qty
      map.set(key, row)
    }
  return [...map.values()]
    .map((r) => ({ ...r, gross: r.unknown ? null : Math.round(r.revenue - r.cost) }))
    .sort((a, b) => (b.gross ?? -Infinity) - (a.gross ?? -Infinity) || b.revenue - a.revenue)
}
