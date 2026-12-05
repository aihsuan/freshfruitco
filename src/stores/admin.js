import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchAllProducts, fetchOrders, updateOrderStatus } from '../services/api'
import { isoDate } from '../data/demoDb'

export const useAdminStore = defineStore('admin', () => {
  const orders = ref([])
  const products = ref([])
  const loading = ref(false)
  const error = ref('')
  let loaded = false

  async function load(force = false) {
    if (loaded && !force) return
    loading.value = true
    error.value = ''
    try {
      ;[orders.value, products.value] = await Promise.all([fetchOrders(), fetchAllProducts()])
      loaded = true
    } catch (e) {
      error.value = '資料載入失敗，請稍後再試'
    } finally {
      loading.value = false
    }
  }

  async function setStatus(order, status) {
    const prev = order.status
    order.status = status
    try {
      await updateOrderStatus(order.id, status)
    } catch (e) {
      order.status = prev
      throw e
    }
  }

  const today = computed(() => isoDate(new Date()))
  const createdOn = (o) => isoDate(new Date(o.created_at))

  return { orders, products, loading, error, load, setStatus, today, createdOn }
})

// 統計工具
export const sumQty = (orders) => orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.qty, 0), 0)
export const sumTotal = (orders) => orders.reduce((n, o) => n + o.total, 0)

// 依商品彙總數量，回傳由多到少 [{ product_id, name, qty, amount }]
export function productTotals(orders) {
  const map = new Map()
  for (const o of orders)
    for (const i of o.items) {
      const row = map.get(i.product_id) || { product_id: i.product_id, name: i.name, qty: 0, amount: 0 }
      row.qty += i.qty
      row.amount += i.qty * i.price
      map.set(i.product_id, row)
    }
  return [...map.values()].sort((a, b) => b.qty - a.qty)
}

// 客戶以「社區 + 戶別 + 姓名」識別
export const customerKey = (o) => `${o.community}|${o.unit}|${o.customer_name}`

export const STATUS = {
  pending: { label: '待確認', tone: 'warn' },
  confirmed: { label: '已確認', tone: 'ok' },
  shipped: { label: '已出貨', tone: 'muted' },
}
