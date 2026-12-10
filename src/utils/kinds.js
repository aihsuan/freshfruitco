// 商品種類（蘋果、芭樂…）：依商品名稱自動判斷
// 比對種類名稱與「其他寫法」，符合的字越長越優先（「橘肉哈密瓜」是哈密瓜，不是柑橘）；與資料庫 20261214000000 相同
const wordsOf = (k) => [k.name, ...(k.keywords || '').split(/[、,，\s]+/)].map((w) => w.trim()).filter(Boolean)

export function guessKind(name, kinds) {
  let best = null
  for (const k of kinds) for (const w of wordsOf(k)) if ((name || '').includes(w) && (!best || w.length > best.len)) best = { id: k.id, len: w.length }
  return best?.id ?? null
}

export const NO_KIND = '未分類'

// 回傳 (訂單商品) => 種類名稱：以商品上設定的為準；商品已刪除時才用名稱判斷
export function kindNamer(products, kinds) {
  const names = new Map(kinds.map((k) => [k.id, k.name]))
  const byId = new Map(products.map((p) => [p.id, p]))
  return (item) => {
    const p = byId.get(item.product_id)
    return names.get(p ? p.kind : guessKind(item.name, kinds)) || NO_KIND
  }
}
