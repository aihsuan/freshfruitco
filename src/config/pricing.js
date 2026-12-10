// 毛利試算設定（只用在後台）
export const SHOPEE_FEE_RATE = 0.18 // 蝦皮手續費 18%
export const LINEPAY_FEE_RATE = 0.022 // LINE Pay 手續費 2.2%（營運報表用，以訂單實付金額計算）

// 回傳 { profit, rate }；資料不齊時回傳 null
// 毛利率 = 毛利 ÷ 售價；蝦皮先扣手續費再減成本
export function margin(price, cost, feeRate = 0) {
  const p = Number(price)
  const c = Number(cost)
  if (!p || p <= 0 || cost === '' || cost === null || cost === undefined || Number.isNaN(c)) return null
  const profit = p * (1 - feeRate) - c
  return { profit, rate: profit / p }
}

export function marginText(m) {
  if (!m) return ''
  return `$${Math.round(m.profit).toLocaleString('zh-TW')} (${(m.rate * 100).toFixed(1)}%)`
}
