// 付款方式：代號固定（cash、linepay），名稱與是否開啟由後台「團購設定」決定
export const PAYMENT_DEFAULTS = [
  { id: 'cash', label: '現金寄管理室' },
  { id: 'linepay', label: 'LINE Pay' },
]

// 統一成 { cash: { enabled, label }, linepay: { enabled, label } }
// 相容舊資料：{ cash: true } 這種布林格式，以及先前的 ecpay（視為 linepay 的開關）
export function normalizePayments(pm) {
  const src = { ...(pm || {}) }
  if (src.ecpay !== undefined && src.linepay === undefined) {
    const v = src.ecpay
    src.linepay = typeof v === 'object' ? { enabled: v.enabled !== false } : v
  }
  const out = {}
  for (const d of PAYMENT_DEFAULTS) {
    const v = src[d.id]
    if (v && typeof v === 'object') out[d.id] = { enabled: v.enabled !== false, label: v.label?.trim() || d.label }
    else out[d.id] = { enabled: v ?? true, label: d.label }
  }
  return out
}

// 訂單上顯示的付款名稱：優先用下單當時存下的名稱
export function paymentLabel(order) {
  if (order.payment_label) return order.payment_label
  if (order.payment_method === 'ecpay') return '綠界付款'
  return PAYMENT_DEFAULTS.find((d) => d.id === order.payment_method)?.label || order.payment_method
}

export const PAYMENT_STATUS = {
  paid: { label: '已付款', tone: 'ok' },
  unpaid: { label: '待付款', tone: 'warn' },
}
