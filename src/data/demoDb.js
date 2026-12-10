// 示範資料庫：沒有設定 Supabase 時，前台與後台共用這份存在 localStorage 的資料
// 前台送出的訂單會出現在後台；後台改的商品、設定、Banner 會反映到前台
import { demoProducts, defaultCategories } from './products'
import { demoBanners } from './banners'
import { normalizePayments } from '../utils/payments'
import { guessKind } from '../utils/kinds'

const KEY = 'ffc-demo-db-v3' // v3：多社區＋宅配格式（之後新增的欄位在 db() 補上）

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

// 示範社區：陸府（lufu）與幸福（happy）
function seedCommunities() {
  const base = defaultSettings()
  const mk = (id, slug, name, i) => ({
    id,
    slug,
    name,
    logo_url: '',
    order_open_at: base.order_open_at,
    order_close_at: base.order_close_at,
    delivery_dates: [...base.delivery_dates],
    payment_methods: normalizePayments({ cash: { enabled: true }, linepay: { enabled: true } }),
    is_active: true,
    sort_order: i,
    is_paused: false,
    order_form: 'unit',
    date_mode: 'fixed',
    open_date_from: 1,
    open_date_to: 10,
    shipping_fee: 200,
    free_zones: { 臺中市: ['大里區', '霧峰區', '烏日區', '太平區', '南屯區', '西屯區', '西區', '中區', '東區', '北區', '南區', '北屯區'] },
    share_image_url: '',
    tagline: '產地直送的當季水果，社區一起團購',
    show_intro: true,
    intro: '我們是在地的水果團購，每週從產地直送當季水果到社區。\n有任何問題歡迎聯絡我們。',
    contact_phone: '0912345678',
    contact_line: '@freshfruit',
    enable_lookup: true,
  })
  // 幸福社區示範「宅配＋不限日期」格式；示範辦公室示範「辦公室＋月結」
  return [
    mk('c-lufu', 'lufu', '示例社區', 0),
    { ...mk('c-happy', 'happy', '幸福社區', 1), order_form: 'delivery', date_mode: 'open' },
    officeCommunity(mk),
  ]
}

function officeCommunity(mk) {
  return {
    ...mk('c-office', 'office', '示範辦公室', 2),
    order_form: 'office',
    payment_methods: normalizePayments({
      cash: { enabled: true, label: '現金' },
      linepay: { enabled: true },
      monthly: { enabled: true },
      cod: { enabled: true },
    }),
  }
}

function seedMonthly() {
  return [
    { id: 'm1', community_id: 'c-office', match_key: '陳經理', company: '業務部', phone: '0422223333', note: '每月 5 號對帳', created_at: new Date().toISOString() },
    { id: 'm2', community_id: 'c-office', match_key: 'Amy', company: '行政部', phone: '', note: '', created_at: new Date().toISOString() },
    { id: 'm3', community_id: 'c-lufu', match_key: 'A棟 8F-2', company: '', phone: '0912000111', note: '', created_at: new Date().toISOString() },
  ]
}

function seed() {
  const products = demoProducts.map((p, i) => ({ ...p, is_active: true, sort_order: i, stock_limit: null }))
  const communities = seedCommunities()
  // 幸福社區：芒果不上架、葡萄特價
  const community_products = []
  for (const c of communities)
    for (const p of products)
      community_products.push({
        community_id: c.id,
        product_id: p.id,
        is_visible: !(c.slug === 'happy' && p.id === 'p7'),
        price: c.slug === 'happy' && p.id === 'p2' ? 620 : null,
        stock_limit: null,
        sold: 0,
      })
  const orders = seedOrders(products).map((o, i) => ({
    ...o,
    community_id: i % 4 === 3 ? 'c-happy' : 'c-lufu',
    community: i % 4 === 3 ? '幸福社區' : '示例社區',
  }))
  return {
    products,
    categories: defaultCategories.map((c) => ({ ...c })),
    banners: demoBanners.map((b, i) => ({ ...b, sort_order: i, community_id: null })),
    communities,
    community_products,
    orders,
    monthly_customers: seedMonthly(),
  }
}

// 舊的示範資料補上後來新增的社區與月結名單
function upgrade(d) {
  if (!d.communities.some((c) => c.id === 'c-office')) {
    const base = d.communities[0]
    d.communities.push(officeCommunity((id, slug, name, i) => ({ ...JSON.parse(JSON.stringify(base)), id, slug, name, sort_order: i, is_default: false })))
    for (const p of d.products)
      d.community_products.push({ community_id: 'c-office', product_id: p.id, is_visible: true, price: null, stock_limit: null, sold: 0 })
  }
  if (!d.monthly_customers) d.monthly_customers = seedMonthly()
  // 商品種類、成本（季節綜合禮盒故意不填，示範「未填成本」的提醒）、其他開支
  if (!d.product_kinds) {
    const kinds = [['蘋果'], ['葡萄'], ['芭樂'], ['柑橘', '蜜柑、椪柑、柑、橘'], ['番茄', '蕃茄'], ['草莓'], ['芒果']]
    d.product_kinds = kinds.map(([name, keywords = ''], i) => ({ id: 'k' + i, name, keywords, sort_order: i }))
    for (const p of d.products) {
      p.kind = guessKind(p.name, d.product_kinds)
      p.cost ??= p.id === 'p8' ? null : Math.round(p.price * 0.7)
    }
    const n = new Date()
    d.expenses = [
      { id: 'e1', month: `${n.getFullYear()}-${pad(n.getMonth() + 1)}`, community_id: null, name: '包材', amount: 600, created_at: n.toISOString() },
    ]
  }
  if (!d.subs_seeded) {
    d.subs_seeded = true
    const lufu = d.communities.find((c) => c.id === 'c-lufu')
    if (lufu && !lufu.sub_communities) lufu.sub_communities = ['陸府森山', '陸府原森']
  }
  if (!d.featured_seeded) {
    d.featured_seeded = true
    const lufu = d.community_products.filter((x) => x.community_id === 'c-lufu')
    ;[3, 0, 5].forEach((i, n) => lufu[i] && (lufu[i].featured_rank = n + 1))
  }
  // 示範辦公室放幾筆月結訂單，方便看月結客戶頁
  if (!d.orders.some((o) => o.community_id === 'c-office')) {
    const now = new Date()
    const mk = (n, name, time, items, back, paid) => {
      const day = new Date(now)
      day.setDate(now.getDate() - back)
      const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0)
      return {
        id: 'FO' + String(n).padStart(4, '0'),
        created_at: day.toISOString(),
        community: '示範辦公室',
        community_id: 'c-office',
        customer_name: name,
        unit: '',
        deliver_by: time,
        note: '',
        subtotal,
        shipping_fee: 0,
        total: subtotal,
        delivery_date: isoDate(day),
        payment_method: 'monthly',
        payment_label: '月結',
        items,
        status: back > 0 ? 'shipped' : 'pending',
        payment_status: paid ? 'paid' : 'unpaid',
        paid_at: paid ? day.toISOString() : null,
      }
    }
    const p = d.products
    const it = (i, q) => ({ product_id: p[i].id, name: p[i].name, price: p[i].price, qty: q })
    d.orders.push(
      mk(1, '陳經理', '12:00', [it(0, 2), it(1, 1)], 40, false),
      mk(2, '陳經理', '', [it(2, 3)], Math.min(now.getDate() - 1, 6), false),
      mk(3, 'Amy', '15:30', [it(3, 1)], Math.min(now.getDate() - 1, 3), false),
      mk(4, '陳經理', '14:00', [it(4, 2)], 0, false),
    )
  }
  // 已出貨但沒有出貨時間的示範訂單：用出貨日期代替（不晚於現在）
  for (const o of d.orders)
    if (o.status === 'shipped' && !o.shipped_at) {
      const t = new Date(`${o.delivery_date}T12:00`)
      o.shipped_at = new Date(Math.min(t, Date.now())).toISOString()
      o.item_costs = Object.fromEntries(
        o.items.map((i) => [i.product_id, d.products.find((p) => p.id === i.product_id)?.cost]).filter(([, c]) => c != null),
      )
    }
  return d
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
    }
    upgrade(cache)
    save()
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
