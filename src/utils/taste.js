// 顧客喜好（只存在這支手機）：買過的商品 +3、加入購物車 +1，分數高的排前面
// 每個社區分開記；不會上傳到伺服器
const keyOf = (slug) => `ffc-taste-v1:${slug}`

export function readTaste(slug) {
  try {
    return JSON.parse(localStorage.getItem(keyOf(slug)) || '{}')
  } catch {
    return {}
  }
}

function bump(slug, ids, n) {
  if (!slug) return
  const t = readTaste(slug)
  for (const id of ids) t[id] = Math.min((t[id] || 0) + n, 999)
  try {
    localStorage.setItem(keyOf(slug), JSON.stringify(t))
  } catch {
    // 儲存空間不足時略過，不影響購物
  }
}

export const noteAdded = (slug, id) => bump(slug, [id], 1)
export const notePurchased = (slug, ids) => bump(slug, ids, 3)
