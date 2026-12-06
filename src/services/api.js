// 前台與後台的資料存取。沒有設定 Supabase 時使用 src/data/demoDb.js 的示範資料。
// Supabase 資料表（之後建立）：products、banners、site_settings（單列）、orders；圖片放 storage bucket「media」
import { supabase } from '../lib/supabase'
import { db, save, newId, toLocalInput } from '../data/demoDb'
import { normalizePayments } from '../utils/payments'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clone = (v) => JSON.parse(JSON.stringify(v))

/* ---------- 商品 ---------- */

// 前台：只取上架中的商品
export async function fetchProducts() {
  if (!supabase) {
    await wait(200)
    return clone(db().products.filter((p) => p.is_active).sort((a, b) => a.sort_order - b.sort_order)).map(
      ({ cost, shopee_price, store_price, ...p }) => p, // 成本、店內價、蝦皮價只給後台
    )
  }
  const { data, error } = await supabase
    .from('products')
    .select('id, name, spec, price, category, image_url, stock_limit, sold')
    .eq('is_active', true)
    .order('sort_order')
  if (error) throw error
  return data
}

// 後台：全部商品（含下架）
export async function fetchAllProducts() {
  if (!supabase) return clone(db().products.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase.from('products').select('*, product_costs(cost, store_price, shopee_price)').order('sort_order')
  if (error) throw error
  return data.map(flattenCost)
}

// 把 product_costs 關聯攤平成 cost、shopee_price 欄位
function flattenCost({ product_costs, ...p }) {
  const c = Array.isArray(product_costs) ? product_costs[0] : product_costs
  return { ...p, cost: c?.cost ?? null, store_price: c?.store_price ?? null, shopee_price: c?.shopee_price ?? null }
}

export async function saveProduct(product) {
  if (!supabase) {
    await wait(300)
    const list = db().products
    // eslint-disable-next-line no-unused-vars
    const { sold, remaining, ...incoming } = product
    product = incoming
    if (product.id) {
      const i = list.findIndex((p) => p.id === product.id)
      list[i] = { ...list[i], ...product }
    } else {
      product = { ...product, id: newId('p'), sort_order: list.length, is_active: product.is_active ?? true }
      list.push(product)
    }
    save()
    return clone(product)
  }
  // sold（已售）只由下單時的資料庫函式累加，後台不覆寫
  // eslint-disable-next-line no-unused-vars
  const { id, cost, store_price, shopee_price, sold, remaining, product_costs, ...fields } = product
  const q = id ? supabase.from('products').update(fields).eq('id', id) : supabase.from('products').insert(fields)
  const { data, error } = await q.select().single()
  if (error) throw error
  // 成本存在只有後台讀得到的 product_costs 表
  if (cost !== undefined || store_price !== undefined || shopee_price !== undefined) {
    const row = { product_id: data.id, updated_at: new Date().toISOString() }
    if (cost !== undefined) row.cost = cost
    if (store_price !== undefined) row.store_price = store_price
    if (shopee_price !== undefined) row.shopee_price = shopee_price
    const { error: e2 } = await supabase.from('product_costs').upsert(row)
    if (e2) throw e2
    return { ...data, cost: cost ?? null, store_price: store_price ?? null, shopee_price: shopee_price ?? null }
  }
  return { ...data, ...(await fetchCost(data.id)) }
}

async function fetchCost(id) {
  const { data } = await supabase.from('product_costs').select('cost, store_price, shopee_price').eq('product_id', id).maybeSingle()
  return { cost: data?.cost ?? null, store_price: data?.store_price ?? null, shopee_price: data?.shopee_price ?? null }
}

export async function deleteProduct(id) {
  if (!supabase) {
    const d = db()
    d.products = d.products.filter((p) => p.id !== id)
    save()
    return
  }
  const { error } = await supabase.from('products').delete().eq('id', id)
  if (error) throw error
}

/* ---------- 分類 ---------- */

export async function fetchCategories() {
  if (!supabase) return clone(db().categories.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase.from('categories').select('id, name, sort_order').order('sort_order')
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
  const { data, error } = await q.select('id, name, sort_order').single()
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

/* ---------- Banner ---------- */

export async function fetchBanners() {
  if (!supabase) return clone(db().banners.sort((a, b) => a.sort_order - b.sort_order))
  const { data, error } = await supabase
    .from('banners')
    .select('id, image_url, title, subtitle, alt, sort_order')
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
      banner = { ...banner, id: newId('b'), sort_order: list.length }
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

/* ---------- 團購設定 ---------- */
// { logo_url, community_name, order_open_at, order_close_at（datetime-local 字串）,
//   delivery_dates: ['YYYY-MM-DD'], payment_methods: { cash: { enabled, label }, linepay: { enabled, label } } }

export async function fetchSettings() {
  if (!supabase) {
    const s = clone(db().settings)
    return { ...s, payment_methods: normalizePayments(s.payment_methods) }
  }
  const { data, error } = await supabase.from('site_settings').select('*').limit(1).maybeSingle()
  if (error) throw error
  if (!data) return null
  return {
    ...data,
    payment_methods: normalizePayments(data.payment_methods),
    order_open_at: data.order_open_at ? toLocalInput(new Date(data.order_open_at)) : '',
    order_close_at: data.order_close_at ? toLocalInput(new Date(data.order_close_at)) : '',
  }
}

export async function saveSettings(settings) {
  if (!supabase) {
    await wait(300)
    db().settings = clone(settings)
    save()
    return clone(settings)
  }
  const row = {
    ...settings,
    id: 1,
    updated_at: new Date().toISOString(),
    order_open_at: settings.order_open_at ? new Date(settings.order_open_at).toISOString() : null,
    order_close_at: settings.order_close_at ? new Date(settings.order_close_at).toISOString() : null,
  }
  const { error } = await supabase.from('site_settings').upsert(row)
  if (error) throw error
  return settings
}

/* ---------- 訂單 ---------- */

// 回傳 { id, total, payment_label }；Supabase 模式由資料庫依商品現價重新計算金額
export async function submitOrder(order) {
  if (!supabase) {
    await wait(800)
    const d = db()
    const id = 'FF' + String(d.orders.length + 1).padStart(5, '0')
    for (const i of order.items) {
      const p = d.products.find((x) => x.id === i.product_id && x.is_active)
      if (!p) throw new Error('有商品已下架，請回購物車確認')
      const left = p.stock_limit == null ? Infinity : p.stock_limit - (p.sold || 0)
      if (i.qty > left) throw new Error(left <= 0 ? `「${p.name}」已售完，請回購物車調整` : `「${p.name}」只剩 ${left} 份，請回購物車調整數量`)
    }
    for (const i of order.items) {
      const p = d.products.find((x) => x.id === i.product_id)
      p.sold = (p.sold || 0) + i.qty
    }
    const payment_status = order.payment_method === 'cash' ? 'paid' : 'unpaid'
    const isLinePay = order.payment_method === 'linepay'
    const payment_token = isLinePay ? crypto.randomUUID() : null
    d.orders.push({
      ...order,
      id,
      created_at: new Date().toISOString(),
      status: isLinePay ? 'awaiting_payment' : 'pending',
      payment_status,
      payment_token,
    })
    save()
    return { id, total: order.total, payment_label: order.payment_label, payment_status, payment_token }
  }
  const { data, error } = await supabase.rpc('place_order', {
    payload: {
      customer_name: order.customer_name,
      unit: order.unit,
      delivery_date: order.delivery_date,
      payment_method: order.payment_method,
      items: order.items.map((i) => ({ product_id: i.product_id, qty: i.qty })),
    },
  })
  if (error) throw new Error(error.message || '訂單送出失敗')
  return data
}

// 後台只看正式訂單：LINE Pay 等待付款中、已取消（付款失敗或逾時）的不算
export async function fetchOrders() {
  if (!supabase) return clone(db().orders.filter((o) => !['awaiting_payment', 'cancelled'].includes(o.status)))
  const { data, error } = await supabase
    .from('orders')
    .select('*')
    .not('status', 'in', '(awaiting_payment,cancelled)')
    .order('created_at')
  if (error) throw error
  return data
}

// status: pending 待確認 → confirmed 已確認 → shipped 已出貨
export async function updateOrderStatus(id, status) {
  if (!supabase) {
    const o = db().orders.find((x) => x.id === id)
    if (o) o.status = status
    save()
    return
  }
  const { error } = await supabase.from('orders').update({ status }).eq('id', id)
  if (error) throw error
}

/* ---------- LINE Pay ---------- */
// 由 Supabase Edge Functions（supabase/functions/linepay-*）向 LINE Pay 建立付款、確認付款

// 回傳 { paymentUrl } 或 { paid: true }
export async function startLinePay(orderId) {
  if (!supabase) {
    // 示範模式：不連 LINE Pay，直接模擬「付款完成後導回」
    return { paymentUrl: `/done?pay=linepay&oid=${encodeURIComponent(orderId)}&transactionId=1234567890123456789` }
  }
  const { data, error } = await supabase.functions.invoke('linepay-request', {
    body: { order_id: orderId, return_base: window.location.origin },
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

// 回傳 { status: 'paid' } 或 { status: 'failed', message }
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

// 取消等待付款的 LINE Pay 訂單（客人按取消、付款失敗、或連不到 LINE Pay），保留的數量會還回去
export async function cancelPendingPayment(orderId, token) {
  if (!orderId || !token) return
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === orderId && x.payment_token === token && x.status === 'awaiting_payment')
    if (o) {
      for (const i of o.items) {
        const p = d.products.find((x) => x.id === i.product_id)
        if (p) p.sold = Math.max(0, (p.sold || 0) - i.qty)
      }
      o.status = 'cancelled'
      save()
    }
    return
  }
  await supabase.rpc('cancel_pending_payment', { p_order_id: orderId, p_token: token })
}

// 前台：查 LINE Pay 付款中訂單的結果 → 'placed' | 'cancelled' | 'awaiting'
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

// 後台：取消訂單（數量還回去）
export async function adminCancelOrder(orderId) {
  if (!supabase) {
    const d = db()
    const o = d.orders.find((x) => x.id === orderId)
    if (!o) throw new Error('找不到訂單')
    if (o.status !== 'cancelled') {
      for (const i of o.items) {
        const p = d.products.find((x) => x.id === i.product_id)
        if (p) p.sold = Math.max(0, (p.sold || 0) - i.qty)
      }
      o.status = 'cancelled'
      save()
    }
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
    for (const id of new Set([...had.keys(), ...want.keys()])) {
      const delta = (want.get(id) || 0) - (had.get(id)?.qty || 0)
      const p = d.products.find((x) => x.id === id)
      if (!p || !delta) continue
      const left = p.stock_limit == null ? Infinity : p.stock_limit - (p.sold || 0)
      if (delta > left) throw new Error(`「${p.name}」只剩 ${Math.max(left, 0)} 份`)
    }
    for (const id of new Set([...had.keys(), ...want.keys()])) {
      const delta = (want.get(id) || 0) - (had.get(id)?.qty || 0)
      const p = d.products.find((x) => x.id === id)
      if (p && delta) p.sold = Math.max(0, (p.sold || 0) + delta)
    }
    const lines = [...want].map(([id, qty]) => {
      const old = had.get(id)
      const p = d.products.find((x) => x.id === id)
      return old ? { ...old, qty } : { product_id: id, name: p.name, price: p.price, qty }
    })
    const old_total = o.total
    o.items = lines
    o.total = lines.reduce((s, l) => s + l.price * l.qty, 0)
    save()
    return { items: clone(lines), total: o.total, old_total }
  }
  const { data, error } = await supabase.rpc('admin_update_order_items', { p_order_id: orderId, p_items: items })
  if (error) throw new Error(error.message)
  return data
}

// 後台手動改付款狀態（例如現金尚未收到、或線下補收）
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

/* ---------- 圖片上傳 ---------- */
// 示範模式存成 data URL；Supabase 模式上傳到 storage 的 media bucket
export async function uploadImage(blob, folder) {
  if (!supabase) {
    return await new Promise((resolve, reject) => {
      const r = new FileReader()
      r.onload = () => resolve(r.result)
      r.onerror = reject
      r.readAsDataURL(blob)
    })
  }
  const ext = blob.type === 'image/png' ? 'png' : 'webp'
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await supabase.storage.from('media').upload(path, blob, { contentType: blob.type })
  if (error) throw error
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl
}
