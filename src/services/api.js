// 前台與後台的資料存取。沒有設定 Supabase 時使用 src/data/demoDb.js 的示範資料。
// Supabase：communities、community_products、products、product_costs、categories、banners、orders；
// 圖片放 storage bucket「media」；LINE Pay 走 Edge Functions（supabase/functions/linepay-*）
import { supabase } from '../lib/supabase'
import { db, save, newId, toLocalInput } from '../data/demoDb'
import { normalizePayments } from '../utils/payments'
import { shippingFee, validPhone, cleanPhone, openDateRange } from '../utils/shipping'
import { turnstileEnabled } from '../utils/turnstile'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clone = (v) => JSON.parse(JSON.stringify(v))
const isoOrNull = (v) => (v ? new Date(v).toISOString() : null)
const localOrEmpty = (v) => (v ? toLocalInput(new Date(v)) : '')
// 月結名單比對：去掉空白、-、括號，英文轉小寫（與資料庫 monthly_norm 相同）
export const monthlyNorm = (s) => String(s || '').replace(/[\s\-()]/g, '').toLowerCase()

/* =====================================================================
   前台
   ===================================================================== */

// 社區的設定、商品（已套用該社區價格與數量）、Banner（共用＋社區專屬）
// 回傳 { community, products, banners }；找不到社區時回傳 null
export async function fetchStorefront(slug) {
  if (!supabase) {
    await wait(200)
    const d = db()
    const c = d.communities.find((x) => x.slug === slug && x.is_active)
    if (!c) return null
    const products = d.products
      .filter((p) => p.is_active)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((p) => {
        const cp = d.community_products.find((x) => x.community_id === c.id && x.product_id === p.id)
        if (!cp || !cp.is_visible) return null
        return {
          id: p.id,
          name: p.name,
          spec: p.spec,
          category: p.category,
          image_url: p.image_url,
          price: cp.price ?? p.price,
          stock_limit: cp.stock_limit ?? p.stock_limit ?? null,
          sold: cp.sold || 0,
          featured_rank: cp.featured_rank ?? null,
        }
      })
      .filter(Boolean)
    const banners = d.banners
      .filter((b) => !b.community_id || b.community_id === c.id)
      .sort((a, b) => (a.community_id ? 1 : 0) - (b.community_id ? 1 : 0) || a.sort_order - b.sort_order)
    const sub_communities = c.order_form === 'unit' ? c.sub_communities || [] : []
    return clone({ community: { ...c, allow_ship: !!c.allow_ship && c.order_form !== 'delivery', sub_communities, payment_methods: normalizePayments(c.payment_methods) }, products, banners })
  }
  const { data, error } = await supabase.rpc('get_storefront', { p_slug: slug })
  if (error) throw error
  if (!data) return null
  data.community.payment_methods = normalizePayments(data.community.payment_methods)
  return data
}

// 舊網址（沒有社區代號）要導去的預設社區
export async function fetchDefaultSlug() {
  if (!supabase) {
    const list = db().communities.filter((c) => c.is_active).sort((a, b) => a.sort_order - b.sort_order)
    return list[0]?.slug || null
  }
  const { data, error } = await supabase.rpc('default_community_slug')
  if (error) throw error
  return data
}

/* =====================================================================
   社區（後台）
   ===================================================================== */

// 時間轉成 datetime-local 字串方便表單編輯
const fromRow = (c) => ({
  ...c,
  payment_methods: normalizePayments(c.payment_methods),
  order_open_at: localOrEmpty(c.order_open_at),
  order_close_at: localOrEmpty(c.order_close_at),
})

export async function fetchCommunities() {
  if (!supabase) return clone(db().communities.sort((a, b) => a.sort_order - b.sort_order)).map(fromRow)
  const { data, error } = await supabase.from('communities').select('*').order('sort_order').order('created_at')
  if (error) throw error
  return data.map(fromRow)
}

// 設為首頁預設社區：沒有代號的網址（/）會導到排序第一個啟用中的社區
export async function setDefaultCommunity(id) {
  const list = await fetchCommunities()
  const ordered = [list.find((c) => c.id === id), ...list.filter((c) => c.id !== id)].filter(Boolean)
  if (!supabase) {
    const d = db()
    ordered.forEach((c, i) => (d.communities.find((x) => x.id === c.id).sort_order = i))
    save()
    return
  }
  for (const [i, c] of ordered.entries()) {
    if (c.sort_order === i) continue
    const { error } = await supabase.from('communities').update({ sort_order: i }).eq('id', c.id)
    if (error) throw error
  }
}

// 新增時可帶 copy_from（社區 id）：一併複製該社區的商品設定（顯示、價格、數量；已售從 0 開始）
export async function saveCommunity(community) {
  // eslint-disable-next-line no-unused-vars
  const { id, copy_from, created_at, ...fields } = community
  const row = {
    ...fields,
    slug: fields.slug?.trim().toLowerCase(),
    name: fields.name?.trim(),
    order_open_at: isoOrNull(fields.order_open_at),
    order_close_at: isoOrNull(fields.order_close_at),
  }
  if (!supabase) {
    await wait(250)
    const d = db()
    if (d.communities.some((c) => c.slug === row.slug && c.id !== id)) throw new Error('這個網址代號已經有社區使用')
    const local = { ...row, order_open_at: fields.order_open_at, order_close_at: fields.order_close_at }
    let saved
    if (id) {
      saved = Object.assign(d.communities.find((c) => c.id === id), local)
    } else {
      saved = { ...local, id: newId('c-'), is_active: true, sort_order: d.communities.length }
      d.communities.push(saved)
      for (const p of d.products) {
        const src = copy_from && d.community_products.find((x) => x.community_id === copy_from && x.product_id === p.id)
        d.community_products.push({
          community_id: saved.id,
          product_id: p.id,
          is_visible: src ? src.is_visible : false,
          price: src ? src.price : null,
          stock_limit: src ? src.stock_limit : null,
          sold: 0,
        })
      }
    }
    save()
    return fromRow(clone(saved))
  }
  const q = id ? supabase.from('communities').update(row).eq('id', id) : supabase.from('communities').insert(row)
  const { data, error } = await q.select().single()
  if (error) {
    if (error.code === '23505') throw new Error('這個網址代號已經有社區使用')
    if (error.code === '23514') throw new Error('網址代號只能用小寫英文、數字和 -，2～31 個字')
    throw error
  }
  if (!id) {
    // 建立這個社區的商品設定：複製來源社區，沒有來源就全部先不顯示
    const { data: products } = await supabase.from('products').select('id')
    let src = []
    if (copy_from) {
      const r = await supabase.from('community_products').select('*').eq('community_id', copy_from)
      src = r.data || []
    }
    const rows = (products || []).map((p) => {
      const s = src.find((x) => x.product_id === p.id)
      return {
        community_id: data.id,
        product_id: p.id,
        is_visible: s ? s.is_visible : false,
        price: s ? s.price : null,
        stock_limit: s ? s.stock_limit : null,
        sold: 0,
      }
    })
    if (rows.length) {
      const { error: e2 } = await supabase.from('community_products').insert(rows)
      if (e2) throw e2
    }
  }
  return fromRow(data)
}

/* =====================================================================
   商品（後台）
   ===================================================================== */

// 每個商品附上 communities: { [社區 id]: { is_visible, price, stock_limit, sold } }
export async function fetchAllProducts() {
  if (!supabase) {
    const d = db()
    return clone(d.products.sort((a, b) => a.sort_order - b.sort_order)).map((p) => ({
      ...p,
      communities: Object.fromEntries(
        d.community_products.filter((x) => x.product_id === p.id).map((x) => [x.community_id, { ...x }]),
      ),
    }))
  }
  const { data, error } = await supabase
    .from('products')
    .select('*, product_costs(cost, store_price, shopee_price), community_products(*)')
    .order('sort_order')
  if (error) throw error
  return data.map(withExtras)
}

function withExtras({ product_costs, community_products, ...p }) {
  const c = Array.isArray(product_costs) ? product_costs[0] : product_costs
  return {
    ...p,
    cost: c?.cost ?? null,
    store_price: c?.store_price ?? null,
    shopee_price: c?.shopee_price ?? null,
    communities: Object.fromEntries((community_products || []).map((x) => [x.community_id, x])),
  }
}

// communities: [{ community_id, is_visible, price, stock_limit }]（已售不覆寫）
export async function saveProduct(product, communities = null) {
  // eslint-disable-next-line no-unused-vars
  const { id, cost, store_price, shopee_price, sold, remaining, product_costs, communities: _c, ...fields } = product
  if (!supabase) {
    await wait(300)
    const d = db()
    let saved
    if (id) {
      // 只更新有傳進來的成本欄位（例如列表的上架開關只傳 is_active）
      const extra = Object.fromEntries(Object.entries({ cost, store_price, shopee_price }).filter(([, v]) => v !== undefined))
      saved = Object.assign(d.products.find((p) => p.id === id), fields, extra)
    } else {
      saved = { ...fields, cost, store_price, shopee_price, id: newId('p'), sort_order: d.products.length, is_active: fields.is_active ?? true }
      d.products.push(saved)
    }
    for (const c of communities || []) {
      const row = d.community_products.find((x) => x.community_id === c.community_id && x.product_id === saved.id)
      if (row) Object.assign(row, { is_visible: c.is_visible, price: c.price, stock_limit: c.stock_limit })
      else d.community_products.push({ ...c, product_id: saved.id, sold: 0 })
    }
    save()
    return (await fetchAllProducts()).find((p) => p.id === saved.id)
  }
  const q = id ? supabase.from('products').update(fields).eq('id', id) : supabase.from('products').insert(fields)
  const { data, error } = await q.select().single()
  if (error) throw error
  if (cost !== undefined || store_price !== undefined || shopee_price !== undefined) {
    const row = { product_id: data.id, updated_at: new Date().toISOString() }
    if (cost !== undefined) row.cost = cost
    if (store_price !== undefined) row.store_price = store_price
    if (shopee_price !== undefined) row.shopee_price = shopee_price
    const { error: e2 } = await supabase.from('product_costs').upsert(row)
    if (e2) throw e2
  }
  if (communities?.length) {
    const rows = communities.map((c) => ({
      community_id: c.community_id,
      product_id: data.id,
      is_visible: c.is_visible,
      price: c.price,
      stock_limit: c.stock_limit,
    }))
    const { error: e3 } = await supabase.from('community_products').upsert(rows, { onConflict: 'community_id,product_id' })
    if (e3) throw e3
  }
  const { data: full, error: e4 } = await supabase
    .from('products')
    .select('*, product_costs(cost, store_price, shopee_price), community_products(*)')
    .eq('id', data.id)
    .single()
  if (e4) throw e4
  return withExtras(full)
}

// 人氣商品：changes = [{ community_id, product_id, featured_rank }]（null＝取消）
export async function saveFeatured(changes) {
  if (!changes.length) return
  if (!supabase) {
    const d = db()
    for (const ch of changes) {
      const row = d.community_products.find((x) => x.community_id === ch.community_id && x.product_id === ch.product_id)
      if (row) row.featured_rank = ch.featured_rank
    }
    save()
    return
  }
  // 先清掉要變動的，再寫入新順序（同一社區的順序互換時不會卡住）
  for (const ch of changes) {
    const { error } = await supabase
      .from('community_products')
      .update({ featured_rank: ch.featured_rank })
      .eq('community_id', ch.community_id)
      .eq('product_id', ch.product_id)
    if (error) throw error
  }
}

export async function deleteProduct(id) {
  if (!supabase) {
    const d = db()
    d.products = d.products.filter((p) => p.id !== id)
    d.community_products = d.community_products.filter((x) => x.product_id !== id)
    save()
    return
  }
  const { error } = await supabase.from('products').delete().eq('id', id)
  if (error) throw error
}

/* =====================================================================
   分類（共用）
   ===================================================================== */

// show_in_all === false 的分類，商品不出現在前台的「全部」
export async function fetchCategories() {
  if (!supabase) return clone(db().categories.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase.from('categories').select('*').order('sort_order')
  if (error) throw error
  return data
}

export async function saveCategory(cat) {
  if (!supabase) {
    const list = db().categories
    if (cat.id) Object.assign(list.find((c) => c.id === cat.id), cat)
    else {
      cat = { ...cat, id: newId('c'), sort_order: cat.sort_order ?? list.length }
      list.push(cat)
    }
    save()
    return clone(cat)
  }
  const { id, ...fields } = cat
  const q = id ? supabase.from('categories').update(fields).eq('id', id) : supabase.from('categories').insert(fields)
  const { data, error } = await q.select('*').single()
  if (error) throw error
  return data
}

// 刪除分類：該分類的商品會變成「未分類」
export async function deleteCategory(id) {
  if (!supabase) {
    const d = db()
    d.categories = d.categories.filter((c) => c.id !== id)
    d.products.forEach((p) => p.category === id && (p.category = null))
    save()
    return
  }
  const { error } = await supabase.from('categories').delete().eq('id', id)
  if (error) throw error
}

/* =====================================================================
   商品種類（蘋果、芭樂…；只在後台用於喜好與報表統計）
   ===================================================================== */
export async function fetchKinds() {
  if (!supabase) return clone(db().product_kinds.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase.from('product_kinds').select('id, name, keywords, sort_order').order('sort_order')
  if (error) throw error
  return data
}

// kind: { id?, name, keywords, sort_order? }
export async function saveKind(kind) {
  const { id, ...fields } = kind
  if (!supabase) {
    const list = db().product_kinds
    if (list.some((k) => k.name === fields.name && k.id !== id)) throw new Error('已經有這個種類')
    let row = id && list.find((k) => k.id === id)
    if (row) Object.assign(row, fields)
    else list.push((row = { keywords: '', ...fields, id: newId('k'), sort_order: fields.sort_order ?? list.length }))
    save()
    return clone(row)
  }
  const q = id ? supabase.from('product_kinds').update(fields).eq('id', id) : supabase.from('product_kinds').insert(fields)
  const { data, error } = await q.select('id, name, keywords, sort_order').single()
  if (error) throw new Error(error.code === '23505' ? '已經有這個種類' : error.message)
  return data
}

// 刪除種類：該種類的商品會變成「未分類」
export async function deleteKind(id) {
  if (!supabase) {
    const d = db()
    d.product_kinds = d.product_kinds.filter((k) => k.id !== id)
    d.products.forEach((p) => p.kind === id && (p.kind = null))
    save()
    return
  }
  const { error } = await supabase.from('product_kinds').delete().eq('id', id)
  if (error) throw error
}

/* =====================================================================
   營運報表
   ===================================================================== */

// 已出貨的訂單，依「標記已出貨」的時間篩選：since ≤ shipped_at < before
export async function fetchShippedOrders(since, before) {
  if (!supabase)
    return clone(db().orders.filter((o) => o.status === 'shipped' && o.shipped_at >= since && o.shipped_at < before))
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, community, community_id, items, item_costs, shipping_fee, total, payment_method, payment_status, shipped_at')
      .eq('status', 'shipped')
      .gte('shipped_at', since)
      .lt('shipped_at', before)
      .order('shipped_at')
      .order('id')
      .range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

// 把某段期間已出貨訂單的成本改用目前的成本重算；communityId 為 null＝全部社區
export async function refreshCosts(since, before, communityId = null) {
  if (!supabase) {
    const d = db()
    for (const o of d.orders)
      if (o.status === 'shipped' && o.shipped_at >= since && o.shipped_at < before && (!communityId || o.community_id === communityId))
        o.item_costs = { ...o.item_costs, ...demoCosts(d, o) }
    save()
    return
  }
  const { error } = await supabase.rpc('admin_refresh_costs', { p_from: since, p_to: before, p_community: communityId })
  if (error) throw error
}

// 其他開支：month 為 'YYYY-MM'；community_id 為 null＝所有社區共用
export async function fetchExpenses(month) {
  if (!supabase) return clone((db().expenses || []).filter((e) => e.month === month))
  const { data, error } = await supabase.from('expenses').select('*').eq('month', month).order('created_at')
  if (error) throw error
  return data
}

export async function saveExpense({ id, month, community_id, name, amount }) {
  const row = { month, community_id, name, amount }
  if (!supabase) {
    const d = db()
    const cur = id && d.expenses.find((e) => e.id === id)
    if (cur) Object.assign(cur, row)
    else d.expenses.push({ ...row, id: newId('e'), created_at: new Date().toISOString() })
    save()
    return
  }
  const { error } = id
    ? await supabase.from('expenses').update(row).eq('id', id)
    : await supabase.from('expenses').insert(row)
  if (error) throw error
}

export async function deleteExpense(id) {
  if (!supabase) {
    const d = db()
    d.expenses = d.expenses.filter((e) => e.id !== id)
    save()
    return
  }
  const { error } = await supabase.from('expenses').delete().eq('id', id)
  if (error) throw error
}

/* =====================================================================
   Banner：community_id 為 null＝所有社區共用
   ===================================================================== */

export async function fetchBanners() {
  if (!supabase) return clone(db().banners.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase
    .from('banners')
    .select('id, image_url, title, subtitle, alt, sort_order, community_id')
    .order('sort_order')
  if (error) throw error
  return data
}

export async function saveBanner(banner) {
  if (!supabase) {
    const list = db().banners
    if (banner.id) {
      const i = list.findIndex((b) => b.id === banner.id)
      list[i] = { ...list[i], ...banner }
    } else {
      banner = { community_id: null, ...banner, id: newId('b'), sort_order: list.length }
      list.push(banner)
    }
    save()
    return clone(banner)
  }
  const { id, ...fields } = banner
  const q = id ? supabase.from('banners').update(fields).eq('id', id) : supabase.from('banners').insert(fields)
  const { data, error } = await q.select().single()
  if (error) throw error
  return data
}

export async function deleteBanner(id) {
  if (!supabase) {
    const d = db()
    d.banners = d.banners.filter((b) => b.id !== id)
    save()
    return
  }
  const { error } = await supabase.from('banners').delete().eq('id', id)
  if (error) throw error
}

/* =====================================================================
   訂單
   ===================================================================== */

// 示範模式：某社區某商品的設定與剩餘數量
function demoStock(d, communityId, productId) {
  const p = d.products.find((x) => x.id === productId)
  const cp = d.community_products.find((x) => x.community_id === communityId && x.product_id === productId)
  const limit = cp?.stock_limit ?? p?.stock_limit ?? null
  return { p, cp, price: cp?.price ?? p?.price, left: limit == null ? Infinity : limit - (cp?.sold || 0) }
}

// 訂單編號：社區代號前兩碼＋台灣時間當天第幾筆（3 碼）＋隨機 3 碼，例如 dr001123（與資料庫相同）
function demoOrderId(d, c) {
  let pfx = c.slug.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toLowerCase()
  if (pfx.length < 2) pfx = 'ff'
  const tw = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Taipei' })
  const today = tw(Date.now())
  const seq = String(d.orders.filter((o) => o.community_id === c.id && tw(o.created_at) === today).length + 1).padStart(3, '0')
  for (;;) {
    const id = pfx + seq + String(Math.floor(Math.random() * 1000)).padStart(3, '0')
    if (!d.orders.some((o) => o.id.toUpperCase() === id.toUpperCase())) return id
  }
}

// order: { community_slug, delivery_date, payment_method, note, items: [{ product_id, qty }],
//   社區取貨：unit（customer_name 選填）；辦公室：customer_name（訂購人）、deliver_by（幾點前送達，選填）；
//   宅配：buyer_*、has_recipient、recipient_*；
//   社區取貨、辦公室也可以寄給其他收件人（社區有開啟時）：has_recipient、recipient_*、ship_slot、sender_name、sender_phone }
// 回傳 { id, subtotal, shipping_fee, total, payment_label, payment_status, payment_token }
// 金額與運費由資料庫依該社區設定重新計算
export async function submitOrder(order, turnstileToken = '') {
  if (!supabase) {
    await wait(800)
    const d = db()
    const c = d.communities.find((x) => x.slug === order.community_slug && x.is_active)
    if (!c) throw new Error('找不到這個社區')
    if (c.is_paused) throw new Error('本期團購尚未開放')
    const isDelivery = c.order_form === 'delivery'
    const isOffice = c.order_form === 'office'
    if (isOffice) {
      if (!order.customer_name?.trim()) throw new Error('請填寫訂購人')
    } else if (isDelivery) {
      if (!order.buyer_name?.trim()) throw new Error('請填寫訂購人姓名')
      if (!validPhone(order.buyer_phone)) throw new Error('請填寫正確的訂購人電話')
      if (!order.buyer_city || !order.buyer_district || !order.buyer_address?.trim()) throw new Error('請填寫完整的訂購人地址')
    } else {
      if (!order.unit?.trim()) throw new Error('請填寫戶別')
      const subs = c.sub_communities || []
      if (subs.length && !order.sub_community) throw new Error('請選擇社區名稱')
      if (subs.length && !subs.includes(order.sub_community)) throw new Error('這個社區名稱已不在選項中，請重新選擇')
    }
    if (order.has_recipient && !isDelivery && !c.allow_ship) throw new Error('目前沒有提供寄給其他收件人，請取消勾選後再送出')
    if (order.has_recipient) {
      if (!order.recipient_name?.trim()) throw new Error('請填寫收件人姓名')
      if (!validPhone(order.recipient_phone)) throw new Error('請填寫正確的收件人電話')
      if (!order.recipient_city || !order.recipient_district || !order.recipient_address?.trim()) throw new Error('請填寫完整的收件人地址')
    }
    if (c.date_mode === 'open') {
      const { min, max } = openDateRange(c)
      if (!order.delivery_date || order.delivery_date < min || order.delivery_date > max) throw new Error('這個出貨日期無法選擇')
    }
    for (const i of order.items) {
      const s = demoStock(d, c.id, i.product_id)
      if (!s.p || !s.p.is_active || !s.cp?.is_visible) throw new Error('有商品已下架，請回購物車確認')
      if (i.qty > s.left) throw new Error(s.left <= 0 ? `「${s.p.name}」已售完，請回購物車調整` : `「${s.p.name}」只剩 ${s.left} 份，請回購物車調整數量`)
    }
    const items = order.items.map((i) => {
      const s = demoStock(d, c.id, i.product_id)
      s.cp.sold = (s.cp.sold || 0) + i.qty
      return { product_id: i.product_id, name: s.p.name, price: s.price, qty: i.qty }
    })
    const subtotal = items.reduce((n, i) => n + i.price * i.qty, 0)
    const ships = isDelivery || !!order.has_recipient
    const fee = ships
      ? shippingFee(c, order.has_recipient ? order.recipient_city : order.buyer_city, order.has_recipient ? order.recipient_district : order.buyer_district) || 0
      : 0
    const total = subtotal + fee
    const id = demoOrderId(d, c)
    const isLinePay = order.payment_method === 'linepay'
    const payment_token = isLinePay ? crypto.randomUUID() : null
    const payment_label = normalizePayments(c.payment_methods)[order.payment_method]?.label || order.payment_method
    d.orders.push({
      id,
      created_at: new Date().toISOString(),
      community: c.name,
      community_id: c.id,
      customer_name: isDelivery ? order.buyer_name.trim() : (order.customer_name || '').trim(),
      unit: isDelivery || isOffice ? '' : order.unit,
      sub_community: !isDelivery && !isOffice && (c.sub_communities || []).length ? order.sub_community : '',
      deliver_by: isOffice && !ships && /^([01]\d|2[0-3]):[0-5]\d$/.test(order.deliver_by || '') ? order.deliver_by : '',
      note: (order.note || '').trim().slice(0, 300),
      subtotal,
      shipping_fee: fee,
      ...(isDelivery
        ? {
            buyer_name: order.buyer_name.trim(),
            buyer_phone: cleanPhone(order.buyer_phone),
            buyer_city: order.buyer_city,
            buyer_district: order.buyer_district,
            buyer_address: order.buyer_address.trim(),
          }
        : {}),
      has_recipient: !!order.has_recipient,
      ...(order.has_recipient
        ? {
            recipient_name: order.recipient_name.trim(),
            recipient_phone: cleanPhone(order.recipient_phone),
            recipient_city: order.recipient_city,
            recipient_district: order.recipient_district,
            recipient_address: order.recipient_address.trim(),
          }
        : {}),
      ship_slot: ships ? order.ship_slot || '' : '',
      sender_name: ships && !isDelivery ? (order.sender_name || '').trim() : '',
      sender_phone: ships && !isDelivery ? cleanPhone(order.sender_phone) : '',
      delivery_date: order.delivery_date,
      payment_method: order.payment_method,
      payment_label,
      items,
      total,
      status: isLinePay ? 'awaiting_payment' : 'pending',
      payment_status: 'unpaid',
      payment_token,
    })
    save()
    return { id, subtotal, shipping_fee: fee, total, payment_label, payment_status: 'unpaid', payment_token }
  }
  const payload = {
    community_slug: order.community_slug,
    customer_name: order.customer_name,
    unit: order.unit,
    sub_community: order.sub_community || '',
    deliver_by: order.deliver_by || '',
    delivery_date: order.delivery_date,
    payment_method: order.payment_method,
    note: order.note,
    buyer_name: order.buyer_name,
    buyer_phone: order.buyer_phone,
    buyer_city: order.buyer_city,
    buyer_district: order.buyer_district,
    buyer_address: order.buyer_address,
    has_recipient: !!order.has_recipient,
    recipient_name: order.recipient_name,
    recipient_phone: order.recipient_phone,
    recipient_city: order.recipient_city,
    recipient_district: order.recipient_district,
    recipient_address: order.recipient_address,
    ship_slot: order.ship_slot || '',
    sender_name: order.sender_name || '',
    sender_phone: order.sender_phone || '',
    items: order.items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
  }
  // 有設定 Turnstile：經過 Edge Function 驗證真人後下單；沒設定（尚未啟用）時直接呼叫資料庫
  if (turnstileEnabled()) {
    const { data, error } = await supabase.functions.invoke('place-order', {
      body: { payload, turnstile_token: turnstileToken },
    })
    if (error) {
      let msg = ''
      try {
        msg = (await error.context?.json())?.error
      } catch {
        /* ignore */
      }
      throw new Error(msg || '訂單送出失敗')
    }
    return data
  }
  const { data, error } = await supabase.rpc('place_order', { payload })
  if (error) throw new Error(error.message || '訂單送出失敗')
  return data
}

// 後台只看正式訂單：LINE Pay 等待付款中、已取消的不算
// 後台取消的訂單也載入（保留紀錄，在客戶紀錄裡看得到）；LINE Pay 沒付款自動取消的不算
// 範圍：since ≤ 下單時間 < before（ISO 字串，不給就不限）；unpaidMonthly：只要還沒結清的月結訂單
export async function fetchOrders({ since = null, before = null, unpaidMonthly = false } = {}) {
  if (!supabase)
    return clone(
      db().orders.filter(
        (o) =>
          o.status !== 'awaiting_payment' &&
          (o.status !== 'cancelled' || o.cancel_source === 'admin') &&
          (!since || o.created_at >= since) &&
          (!before || o.created_at < before) &&
          (!unpaidMonthly || (o.payment_method === 'monthly' && o.payment_status !== 'paid' && o.status !== 'cancelled')),
      ),
    )
  // 一次最多回傳 1000 筆，分頁讀完
  const out = []
  for (let from = 0; ; from += 1000) {
    let q = supabase
      .from('orders')
      .select('*')
      .neq('status', 'awaiting_payment')
      .or('status.neq.cancelled,cancel_source.eq.admin')
    if (since) q = q.gte('created_at', since)
    if (before) q = q.lt('created_at', before)
    if (unpaidMonthly) q = q.eq('payment_method', 'monthly').neq('payment_status', 'paid').neq('status', 'cancelled')
    const { data, error } = await q.order('created_at').order('id').range(from, from + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

// 示範模式：訂單商品目前的成本 { 商品 id: 成本 }
const demoCosts = (d, o) =>
  Object.fromEntries(
    o.items.map((i) => [i.product_id, d.products.find((p) => p.id === i.product_id)?.cost]).filter(([, c]) => c !== null && c !== undefined),
  )

// status: pending 待確認 → confirmed 已確認 → shipped 已出貨
// 標記已出貨時，資料庫會自動記下出貨時間與當時的商品成本（營運報表用）；改回未出貨就清掉
export async function updateOrderStatus(id, status) {
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === id)
    if (o && o.status !== status) {
      o.status = status
      const shipped = status === 'shipped'
      Object.assign(o, { shipped_at: shipped ? new Date().toISOString() : null, item_costs: shipped ? demoCosts(d, o) : {} })
    }
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ status }).eq('id', id)
  if (error) throw error
}

// 後台手動改付款狀態（現金收款後標記已付款）
export async function updateOrderPayment(id, payment_status) {
  const paid_at = payment_status === 'paid' ? new Date().toISOString() : null
  if (!supabase) {
    const o = db().orders.find((x) => x.id === id)
    if (o) Object.assign(o, { payment_status, paid_at })
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ payment_status, paid_at }).eq('id', id)
  if (error) throw error
}

// 後台手動更改付款方式（例如客人改用現金，就不會在確認時變成月結客戶）
export async function updateOrderMethod(id, payment_method, payment_label) {
  if (!supabase) {
    const o = db().orders.find((x) => x.id === id)
    if (o) Object.assign(o, { payment_method, payment_label })
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ payment_method, payment_label }).eq('id', id)
  if (error) throw error
}

// 示範模式：把訂單保留的數量還給該社區
function demoRelease(d, o) {
  for (const i of o.items) {
    const cp = d.community_products.find((x) => x.community_id === o.community_id && x.product_id === i.product_id)
    if (cp) cp.sold = Math.max(0, (cp.sold || 0) - i.qty)
  }
  o.status = 'cancelled'
}

// 後台：取消訂單（數量還回該社區）
export async function adminCancelOrder(orderId) {
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === orderId)
    if (!o) throw new Error('找不到訂單')
    if (o.status !== 'cancelled') {
      demoRelease(d, o)
      Object.assign(o, { cancel_source: 'admin', cancelled_at: new Date().toISOString() })
    }
    save()
    return
  }
  const { error } = await supabase.rpc('admin_cancel_order', { p_order_id: orderId })
  if (error) throw new Error(error.message)
}

// 後台：修改訂單商品 items: [{ product_id, qty }] → { items, total, old_total }
export async function adminUpdateOrderItems(orderId, items) {
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === orderId)
    if (!o) throw new Error('找不到訂單')
    const want = new Map()
    for (const i of items) if (i.qty > 0) want.set(i.product_id, (want.get(i.product_id) || 0) + i.qty)
    if (!want.size) throw new Error('訂單至少要有一項商品；要整筆取消請用「取消訂單」')
    const had = new Map(o.items.map((i) => [i.product_id, i]))
    const ids = [...new Set([...had.keys(), ...want.keys()])]
    for (const id of ids) {
      const delta = (want.get(id) || 0) - (had.get(id)?.qty || 0)
      const s = demoStock(d, o.community_id, id)
      if (s.p && delta > s.left) throw new Error(`「${s.p.name}」只剩 ${Math.max(s.left, 0)} 份`)
    }
    for (const id of ids) {
      const delta = (want.get(id) || 0) - (had.get(id)?.qty || 0)
      if (!delta) continue
      let s = demoStock(d, o.community_id, id)
      if (!s.p) continue
      if (!s.cp) {
        d.community_products.push({ community_id: o.community_id, product_id: id, is_visible: false, price: null, stock_limit: null, sold: 0 })
        s = demoStock(d, o.community_id, id)
      }
      s.cp.sold = Math.max(0, (s.cp.sold || 0) + delta)
    }
    const lines = [...want].map(([id, qty]) => {
      const old = had.get(id)
      const s = demoStock(d, o.community_id, id)
      return old ? { ...old, qty } : { product_id: id, name: s.p.name, price: s.price, qty }
    })
    const old_total = o.total
    o.items = lines
    o.subtotal = lines.reduce((n, l) => n + l.price * l.qty, 0)
    o.total = o.subtotal + (o.shipping_fee || 0)
    save()
    return { items: clone(lines), subtotal: o.subtotal, total: o.total, old_total }
  }
  const { data, error } = await supabase.rpc('admin_update_order_items', { p_order_id: orderId, p_items: items })
  if (error) throw new Error(error.message)
  return data
}

/* =====================================================================
   LINE Pay（Edge Functions）
   ===================================================================== */

// returnBase：付款後導回的社區網址（例如 https://網址/lufu）
// 回傳 { paymentUrl } 或 { paid: true }
export async function startLinePay(orderId, returnBase) {
  if (!supabase) {
    // 示範模式：不連 LINE Pay，直接模擬「付款完成後導回」
    const path = new URL(returnBase).pathname.replace(/\/$/, '')
    return { paymentUrl: `${path}/done?pay=linepay&oid=${encodeURIComponent(orderId)}&transactionId=1234567890123456789` }
  }
  const { data, error } = await supabase.functions.invoke('linepay-request', {
    body: { order_id: orderId, return_base: returnBase },
  })
  if (error) {
    let msg = ''
    try {
      msg = (await error.context?.json())?.error
    } catch {
      /* ignore */
    }
    throw new Error(msg || '無法連線到 LINE Pay，請稍後再試')
  }
  return data
}

// 回傳 { status: 'paid', order } 或 { status: 'failed', message }
export async function confirmLinePay(orderId, transactionId) {
  if (!supabase) {
    await wait(600)
    const o = db().orders.find((x) => x.id === orderId)
    if (!o || o.status !== 'awaiting_payment') return { status: 'failed', message: '付款已逾時，訂單未成立，請重新下單' }
    Object.assign(o, { status: 'pending', payment_status: 'paid' })
    save()
    return { status: 'paid', order: clone(o) }
  }
  const { data, error } = await supabase.functions.invoke('linepay-confirm', {
    body: { order_id: orderId, transaction_id: String(transactionId) },
  })
  if (error) {
    let body = null
    try {
      body = await error.context?.json()
    } catch {
      /* ignore */
    }
    return { status: 'failed', message: body?.message || '付款確認失敗，請稍後再試' }
  }
  return data
}

// 取消等待付款的 LINE Pay 訂單，保留的數量會還回去
export async function cancelPendingPayment(orderId, token) {
  if (!orderId || !token) return
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === orderId && x.payment_token === token && x.status === 'awaiting_payment')
    if (o) {
      demoRelease(d, o)
      save()
    }
    return
  }
  await supabase.rpc('cancel_pending_payment', { p_order_id: orderId, p_token: token })
}

// 前台訂單查詢：訂單編號＋戶別（社區取貨）或訂單編號＋訂購人姓名（宅配）
// 查不到回傳 null；回傳的電話、地址會遮蔽
export async function lookupOrder(slug, orderId, identifier) {
  const norm = (s) => String(s || '').replace(/\s/g, '').toLowerCase()
  if (!supabase) {
    await wait(400)
    const d = db()
    const c = d.communities.find((x) => x.slug === slug && x.is_active && x.enable_lookup)
    const id = String(orderId || '').replace(/\s/g, '').toUpperCase()
    const o = c && d.orders.find((x) => x.id.toUpperCase() === id && x.community_id === c.id && x.status !== 'awaiting_payment')
    if (!o || !norm(identifier)) return null
    const target = o.buyer_name != null || c.order_form === 'delivery' ? o.buyer_name : o.unit ? o.unit : o.customer_name
    if (norm(target) !== norm(identifier)) return null
    const ph = o.buyer_phone || ''
    return clone({
      id: o.id,
      created_at: o.created_at,
      status: o.status,
      payment_status: o.payment_status,
      payment_label: o.payment_label,
      delivery_date: o.delivery_date,
      unit: o.unit,
      sub_community: o.sub_community || '',
      customer_name: !o.unit && o.buyer_name == null ? o.customer_name : null,
      deliver_by: o.deliver_by || '',
      ship_slot: o.ship_slot || '',
      buyer_name: o.buyer_name ?? null,
      buyer_phone: ph.length >= 7 ? ph.slice(0, 4) + '•'.repeat(ph.length - 7) + ph.slice(-3) : ph ? '•••' : '',
      ship_area: o.has_recipient ? `${o.recipient_city}${o.recipient_district}` : `${o.buyer_city || ''}${o.buyer_district || ''}`,
      items: o.items,
      subtotal: o.subtotal ?? o.total,
      shipping_fee: o.shipping_fee || 0,
      total: o.total,
    })
  }
  const { data, error } = await supabase.rpc('lookup_order', { p_slug: slug, p_order_id: orderId, p_identifier: identifier })
  if (error) throw error
  return data
}

/* =====================================================================
   月結客戶名單（各社區）
   ===================================================================== */

export async function fetchMonthlyCustomers(communityId) {
  if (!supabase) return clone((db().monthly_customers || []).filter((m) => m.community_id === communityId))
  const { data, error } = await supabase.from('monthly_customers').select('*').eq('community_id', communityId).order('created_at')
  if (error) throw error
  return data
}

// m: { id?, community_id, match_key, company, phone, note }
export async function saveMonthlyCustomer(m) {
  const row = {
    community_id: m.community_id,
    match_key: (m.match_key || '').trim(),
    company: (m.company || '').trim(),
    phone: (m.phone || '').trim(),
    note: (m.note || '').trim(),
  }
  if (!row.match_key) throw new Error('請填寫比對用的名稱')
  if (!supabase) {
    const d = db()
    d.monthly_customers ||= []
    const dup = d.monthly_customers.find(
      (x) => x.community_id === row.community_id && x.id !== m.id && monthlyNorm(x.match_key) === monthlyNorm(row.match_key),
    )
    if (dup) throw new Error('名單裡已經有這位客戶')
    const cur = m.id && d.monthly_customers.find((x) => x.id === m.id)
    if (cur) Object.assign(cur, row)
    else d.monthly_customers.push({ ...row, id: newId('m'), created_at: new Date().toISOString() })
    save()
    return
  }
  const q = m.id
    ? supabase.from('monthly_customers').update(row).eq('id', m.id)
    : supabase.from('monthly_customers').insert(row)
  const { error } = await q
  if (error) throw new Error(error.code === '23505' ? '名單裡已經有這位客戶' : error.message)
}

export async function deleteMonthlyCustomer(id) {
  if (!supabase) {
    const d = db()
    d.monthly_customers = (d.monthly_customers || []).filter((x) => x.id !== id)
    save()
    return
  }
  const { error } = await supabase.from('monthly_customers').delete().eq('id', id)
  if (error) throw error
}

// 一次把多張訂單標記為已付款（月結結清）
// 合併列印：把這些訂單設成同一組（group 為空字串＝取消合併）
export async function setMergeGroup(ids, group) {
  if (!ids.length) return
  if (!supabase) {
    for (const o of db().orders) if (ids.includes(o.id)) o.merge_group = group
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ merge_group: group }).in('id', ids)
  if (error) throw error
}

/* =====================================================================
   蝦皮批次上架
   ===================================================================== */
// 商品圖轉成蝦皮收的 JPG（正方形、2MB 以內），存到 media/shopee/ 並回傳網址；示範模式直接用原圖
export async function shopeeImage(product) {
  if (!supabase) return product.image_url
  const res = await fetch(product.image_url)
  if (!res.ok) throw new Error(`「${product.name}」的商品圖讀取失敗`)
  const bmp = await createImageBitmap(await res.blob())
  const side = Math.min(bmp.width, bmp.height)
  const size = Math.min(side, 1200)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, size, size)
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size)
  let blob = null
  for (const q of [0.9, 0.8, 0.7, 0.6]) {
    blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q))
    if (blob.size < 1.9 * 1024 * 1024) break
  }
  // 每次用新檔名（覆蓋舊檔需要額外權限，蝦皮也可能快取舊圖）
  const path = `shopee/${product.id}-${Date.now()}.jpg`
  const { error } = await supabase.storage.from('media').upload(path, blob, { contentType: 'image/jpeg' })
  if (error) throw new Error(`「${product.name}」的圖片上傳失敗`)
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl
}

// 標記商品已匯出到蝦皮範本
export async function markShopeeExported(ids) {
  if (!ids.length) return
  const at = new Date().toISOString()
  if (!supabase) {
    for (const p of db().products) if (ids.includes(p.id)) p.shopee_exported_at = at
    save()
    return at
  }
  const { error } = await supabase.from('products').update({ shopee_exported_at: at }).in('id', ids)
  if (error) throw error
  return at
}

// 蝦皮範本存在後台私用空間（不公開），上傳一次之後每次匯出直接沿用；示範模式存在這台瀏覽器
const TEMPLATE_PATH = 'shopee/template.xlsx'
const DEMO_TEMPLATE_KEY = 'ffc-shopee-template'
const toB64 = (buf) => {
  let s = ''
  const bytes = new Uint8Array(buf)
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer

// 回傳 { buffer, savedAt } 或 null（還沒存過）
export async function loadShopeeTemplate() {
  if (!supabase) {
    const raw = localStorage.getItem(DEMO_TEMPLATE_KEY)
    if (!raw) return null
    const { b64, at } = JSON.parse(raw)
    return { buffer: fromB64(b64), savedAt: at }
  }
  const { data: files, error } = await supabase.storage.from('admin-files').list('shopee')
  if (error) throw error
  const meta = files.find((f) => f.name === 'template.xlsx')
  if (!meta) return null
  const { data, error: e2 } = await supabase.storage.from('admin-files').download(TEMPLATE_PATH)
  if (e2) throw e2
  return { buffer: await data.arrayBuffer(), savedAt: meta.updated_at || meta.created_at }
}

export async function saveShopeeTemplate(buffer) {
  const at = new Date().toISOString()
  if (!supabase) {
    localStorage.setItem(DEMO_TEMPLATE_KEY, JSON.stringify({ b64: toB64(buffer), at }))
    return at
  }
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const { error } = await supabase.storage.from('admin-files').upload(TEMPLATE_PATH, blob, { upsert: true, contentType: blob.type })
  if (error) throw new Error('範本儲存失敗')
  return at
}

// 存商品介紹（蝦皮與官網共用）：[{ ids, text }]
export async function saveIntros(list) {
  if (!supabase) {
    for (const { ids, text } of list) for (const p of db().products) if (ids.includes(p.id)) p.web_description = text
    save()
    return
  }
  for (const { ids, text } of list) {
    const { error } = await supabase.from('products').update({ web_description: text }).in('id', ids)
    if (error) throw error
  }
}

// 匯入官網後回來記錄：官網商品 id、匯入時間、官網用的商品介紹（下次匯出直接帶入）
export async function markWebExported(ids, webProductId, description) {
  if (!ids.length) return
  const patch = { web_exported_at: new Date().toISOString(), web_product_id: webProductId, web_description: description }
  if (!supabase) {
    for (const p of db().products) if (ids.includes(p.id)) Object.assign(p, patch)
    save()
    return patch
  }
  const { error } = await supabase.from('products').update(patch).in('id', ids)
  if (error) throw error
  return patch
}

export async function markOrdersPaid(ids) {
  if (!ids.length) return
  const paid_at = new Date().toISOString()
  if (!supabase) {
    for (const o of db().orders) if (ids.includes(o.id)) Object.assign(o, { payment_status: 'paid', paid_at })
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ payment_status: 'paid', paid_at }).in('id', ids)
  if (error) throw error
}

/* =====================================================================
   錯誤紀錄（後台）
   ===================================================================== */
export async function fetchClientErrors() {
  if (!supabase) return []
  const { data, error } = await supabase.from('client_errors').select('*').order('last_at', { ascending: false }).limit(100)
  if (error) throw error
  return data
}

export async function clearClientErrors() {
  if (!supabase) return
  const { error } = await supabase.from('client_errors').delete().gte('id', 0)
  if (error) throw error
}

// 查 LINE Pay 付款中訂單的結果 → 'placed' | 'cancelled' | 'awaiting'
export async function checkPendingPayment(orderId, token) {
  if (!supabase) {
    const o = db().orders.find((x) => x.id === orderId && x.payment_token === token)
    if (!o || o.status === 'cancelled') return 'cancelled'
    return o.status === 'awaiting_payment' ? 'awaiting' : 'placed'
  }
  const { data, error } = await supabase.rpc('check_pending_payment', { p_order_id: orderId, p_token: token })
  if (error) throw error
  return data
}

/* =====================================================================
   圖片上傳：示範模式存成 data URL；Supabase 上傳到 media bucket
   ===================================================================== */
export async function uploadImage(blob, folder) {
  if (!supabase) {
    return await new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result)
      r.onerror = reject
      r.readAsDataURL(blob)
    })
  }
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg' }[blob.type] || 'webp'
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from('media').upload(path, blob, { contentType: blob.type })
  if (error) throw error
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl
}
