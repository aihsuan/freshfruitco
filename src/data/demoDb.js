// 示範資料庫：沒有設定 Supabase 時，前台與後台共用這份存在 localStorage 的資料
// 前台送出的訂單會出現在後台；後台改的商品、設定、Banner 會反映到前台
import { demoProducts, defaultCategories } from './products'
import { demoBanners } from './banners'
import { normalizePayments } from '../utils/payments'

const KEY = 'ffc-demo-db-v1'

export const pad = (n) => String(n).padStart(2, '0')
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

// 固定種子的亂數，讓示範資料每次產生都一樣
function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

const customers = [
  { name: '陳小姐', unit: 'A棟 8F-2' },
  { name: '王先生', unit: 'B棟 3F-1' },
  { name: '林小姐', unit: 'A棟 12F-5' },
  { name: '張小姐', unit: 'C棟 6F-3' },
  { name: '李太太', unit: 'B棟 9F-2' },
  { name: '黃先生', unit: 'A棟 2F-1' },
  { name: '吳小姐', unit: 'C棟 11F-4' },
  { name: '劉先生', unit: 'B棟 15F-3' },
  { name: '蔡小姐', unit: 'A棟 5F-6' },
  { name: '鄭太太', unit: 'C棟 4F-2' },
]

// 下一個出貨日（週三、週六出貨）
function nextDelivery(from) {
  const d = new Date(from)
  d.setDate(d.getDate() + 1)
  while (![3, 6].includes(d.getDay())) d.setDate(d.getDate() + 1)
  return d
}

function seedOrders(products) {
  const rand = rng(20261205)
  const pick = (arr) => arr[Math.floor(rand() * arr.length)]
  const now = new Date()
  const today = isoDate(now)
  const orders = []
  let seq = 1

  // 近 180 天的歷史訂單 + 今天的訂單
  for (let back = 180; back >= 0; back--) {
    const day = new Date(now)
    day.setDate(now.getDate() - back)
    const isToday = back === 0
    const count = isToday ? 9 : Math.floor(rand() * 4)
    for (let k = 0; k < count; k++) {
      // 陳小姐、王先生、林小姐下單比較頻繁
      const c = rand() < 0.45 ? customers[Math.floor(rand() * 3)] : pick(customers)
      const lines = new Map()
      const n = 1 + Math.floor(rand() * 3)
      for (let j = 0; j < n; j++) {
        const p = products[Math.floor(Math.pow(rand(), 1.6) * products.length)]
        lines.set(p.id, (lines.get(p.id) || 0) + 1 + Math.floor(rand() * 2))
      }
      const items = [...lines].map(([id, qty]) => {
        const p = products.find((x) => x.id === id)
        return { product_id: id, name: p.name, price: p.price, qty }
      })
      const created = new Date(day)
      const hour = isToday ? Math.max(7, Math.min(now.getHours(), 22)) : 8 + Math.floor(rand() * 14)
      created.setHours(isToday ? 7 + Math.floor(rand() * Math.max(1, hour - 7)) : hour, Math.floor(rand() * 60), 0, 0)
      if (created > now) created.setTime(now.getTime() - (k + 1) * 600000)
      const delivery = isoDate(nextDelivery(day))
      orders.push({
        id: 'FF' + pad(seq++).padStart(5, '0'),
        created_at: created.toISOString(),
        community: '示例社區',
        customer_name: c.name,
        unit: c.unit,
        delivery_date: delivery,
        payment_method: rand() < 0.6 ? 'cash' : 'linepay',
        items,
        total: items.reduce((s, i) => s + i.price * i.qty, 0),
        status: delivery < today ? 'shipped' : isToday && rand() < 0.4 ? 'pending' : 'confirmed',
        payment_status: 'paid',
      })
    }
  }
  return orders
}

function defaultSettings() {
  const now = new Date()
  const open = new Date(now)
  open.setDate(now.getDate() - 3)
  open.setHours(9, 0, 0, 0)
  const close = new Date(now)
  close.setDate(now.getDate() + 10)
  close.setHours(21, 0, 0, 0)
  const dates = []
  let d = new Date(now)
  while (dates.length < 4) {
    d = nextDelivery(d)
    dates.push(isoDate(d))
  }
  return {
    logo_url: '',
    community_name: '示例社區',
    order_open_at: toLocalInput(open),
    order_close_at: toLocalInput(close),
    delivery_dates: dates,
    payment_methods: normalizePayments(),
  }
}

// datetime-local 格式：YYYY-MM-DDTHH:mm
export function toLocalInput(d) {
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function seed() {
  const products = demoProducts.map((p, i) => ({ ...p, is_active: true, sort_order: i }))
  return {
    products,
    categories: defaultCategories.map((c) => ({ ...c })),
    banners: demoBanners.map((b, i) => ({ ...b, sort_order: i })),
    settings: defaultSettings(),
    orders: seedOrders(products),
  }
}

let cache = null
export function db() {
  if (!cache) {
    try {
      cache = JSON.parse(localStorage.getItem(KEY))
    } catch {
      cache = null
    }
    if (!cache) {
      cache = seed()
      save()
    }
    // 舊版示範資料沒有分類表時補上
    if (!cache.categories) {
      cache.categories = defaultCategories.map((c) => ({ ...c }))
      save()
    }
  }
  return cache
}

export function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch (e) {
    // 圖片太多時可能超過瀏覽器的儲存上限（約 5MB）
    throw new Error('示範資料庫空間不足，請刪除部分圖片後再試')
  }
}

export function resetDemoDb() {
  localStorage.removeItem(KEY)
  cache = null
}

export const newId = (prefix) => prefix + Date.now().toString(36) + Math.floor(Math.random() * 1000)
