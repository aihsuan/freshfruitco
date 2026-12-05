// 分享購物車：把 [商品 id, 數量] 編進網址，例如 https://網址/?cart=xxxx
// 只放 id 和數量，價格、名稱一律以打開連結時的最新商品資料為準

export function encodeCart(lines) {
  const data = lines.map((l) => [l.product.id, l.qty])
  const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(data))))
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeCart(code) {
  try {
    const b64 = code.replace(/-/g, '+').replace(/_/g, '/')
    const data = JSON.parse(decodeURIComponent(escape(atob(b64))))
    if (!Array.isArray(data)) return []
    return data
      .filter((x) => Array.isArray(x) && x.length === 2)
      .map(([id, qty]) => ({ id: String(id), qty: Math.min(99, Math.max(1, parseInt(qty, 10) || 1)) }))
      .slice(0, 50)
  } catch {
    return []
  }
}

export function shareUrl(lines) {
  return `${window.location.origin}/?cart=${encodeCart(lines)}`
}
