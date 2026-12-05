import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'

const KEY = 'ffc-cart-v1'

export const useCartStore = defineStore('cart', () => {
  // { [productId]: { product, qty } }
  const items = ref(JSON.parse(localStorage.getItem(KEY) || '{}'))
  watch(items, (v) => localStorage.setItem(KEY, JSON.stringify(v)), { deep: true })

  const lines = computed(() => Object.values(items.value))
  const count = computed(() => lines.value.reduce((n, l) => n + l.qty, 0))
  const total = computed(() => lines.value.reduce((n, l) => n + l.qty * l.product.price, 0))

  const qtyOf = (id) => items.value[id]?.qty ?? 0

  function add(product) {
    const line = items.value[product.id]
    if (line) line.qty = Math.min(line.qty + 1, 99)
    else items.value[product.id] = { product, qty: 1 }
  }

  // 加入指定數量（分享連結合併用）
  function addQty(product, qty) {
    const line = items.value[product.id]
    if (line) line.qty = Math.min(line.qty + qty, 99)
    else items.value[product.id] = { product, qty: Math.min(qty, 99) }
  }

  function decrease(id) {
    const line = items.value[id]
    if (!line) return
    if (line.qty <= 1) delete items.value[id]
    else line.qty--
  }

  function clear() {
    items.value = {}
  }

  // 用最新商品資料更新購物車：下架或已刪除的移除，名稱、價格、圖片換成最新
  // 回傳被移除的商品名稱
  function sync(products) {
    const byId = new Map(products.map((p) => [String(p.id), p]))
    const removed = []
    for (const [id, line] of Object.entries(items.value)) {
      const p = byId.get(id)
      if (!p) {
        removed.push(line.product.name)
        delete items.value[id]
      } else line.product = { ...p }
    }
    return removed
  }

  return { items, lines, count, total, qtyOf, add, addQty, decrease, clear, sync }
})
