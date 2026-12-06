// 最近一筆訂單：存在這支手機的瀏覽器，LINE Pay 付款導回或稍後再付款時使用
const KEY = 'ffc-last-order'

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
