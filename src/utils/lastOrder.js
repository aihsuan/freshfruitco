// 最近一筆訂單：存在這支手機的瀏覽器
const KEY = 'ffc-last-order'
// LINE Pay 付款中的訂單（付款成功才會變成「最近一筆訂單」）
const PENDING_KEY = 'ffc-pending-pay'

export function saveLastOrder(order) {
  localStorage.setItem(KEY, JSON.stringify(order))
}

export function loadLastOrder() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || sessionStorage.getItem(KEY) || 'null')
  } catch {
    return null
  }
}

export function savePendingPay(order) {
  localStorage.setItem(PENDING_KEY, JSON.stringify(order))
}

export function loadPendingPay() {
  try {
    return JSON.parse(localStorage.getItem(PENDING_KEY) || 'null')
  } catch {
    return null
  }
}

export function clearPendingPay() {
  localStorage.removeItem(PENDING_KEY)
}
