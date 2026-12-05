// 付款方式：代號固定（cash、ecpay），名稱與是否開啟由後台「團購設定」決定
export const PAYMENT_DEFAULTS = [
  { id: 'cash', label: '現金寄管理室' },
  { id: 'ecpay', label: '綠界付款' },
]

// 統一成 { cash: { enabled, label }, ecpay: { enabled, label } }
// 也相容舊格式 { cash: true, ecpay: false }
export function normalizePayments(pm) {
  const out = {}
  for (const d of PAYMENT_DEFAULTS) {
    const v = pm?.[d.id]
    if (v && typeof v === 'object') out[d.id] = { enabled: v.enabled !== false, label: v.label?.trim() || d.label }
    else out[d.id] = { enabled: v ?? true, label: d.label }
  }
  return out
}

// 訂單上顯示的付款名稱：優先用下單當時存下的名稱
export function paymentLabel(order) {
  return order.payment_label || PAYMENT_DEFAULTS.find((d) => d.id === order.payment_method)?.label || order.payment_method
}
