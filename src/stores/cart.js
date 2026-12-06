import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { remainingOf } from '../utils/stock'

const KEY = 'ffc-cart-v1'

export const useCartStore = defineStore('cart', () => {
  // { [productId]: { product, qty } }
  const items = ref(JSON.parse(localStorage.getItem(KEY) || '{}'))
  watch(items, (v) => localStorage.setItem(KEY, JSON.stringify(v)), { deep: true })

  const lines = computed(() => Object.values(items.value))
  const count = computed(() => lines.value.reduce((n, l) => n + l.qty, 0))
  const total = computed(() => lines.value.reduce((n, l) => n + l.qty * l.product.price, 0))

  const qtyOf = (id) => items.value[id]?.qty ?? 0

  // 不超過剩餘數量
  function add(product) {
    const max = remainingOf(product)
    const line = items.value[product.id]
    if (line) line.qty = Math.min(line.qty + 1, max)
    else if (max > 0) items.value[product.id] = { product, qty: 1 }
  }

  // 加入指定數量（分享連結合併用）
  function addQty(product, qty) {
    const line = items.value[product.id]
    const max = remainingOf(product)
    if (line) line.qty = Math.min(line.qty + qty, max)
    else if (max > 0) items.value[product.id] = { product, qty: Math.min(qty, max) }
  }

  function decrease(id) {
    const line = items.value[id]
    if (!line) return
    if (line.qty <= 1) delete items.value[id]
    else line.qty--
  }

  function remove(id) {
    delete items.value[id]
  }

  function clear() {
    items.value = {}
  }

  // 用最新商品資料更新購物車：下架、刪除或售完的移除；超過剩餘數量的調降
  // 回傳需要提醒的訊息
  function sync(products) {
    const byId = new Map(products.map((p) => [String(p.id), p]))
    const notes = []
    for (const [id, line] of Object.entries(items.value)) {
      const p = byId.get(id)
      const max = p ? remainingOf(p) : 0
      if (!p || max <= 0) {
        notes.push(`${line.product.name} ${p ? '已售完' : '已下架'}，已從購物車移除`)
        delete items.value[id]
        continue
      }
      line.product = { ...p }
      if (line.qty > max) {
        line.qty = max
        notes.push(`${p.name} 只剩 ${max} 份，數量已調整`)
      }
    }
    return notes
  }

  return { items, lines, count, total, qtyOf, add, addQty, decrease, remove, clear, sync }
})
