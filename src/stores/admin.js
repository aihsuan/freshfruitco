import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchAllProducts, fetchCommunities, fetchOrders, fetchKinds, updateOrderStatus, saveMonthlyCustomer } from '../services/api'
import { isoDate } from '../data/demoDb'
import { mergeIndex } from '../utils/merge'

const SCOPE_KEY = 'ffc-admin-community'

export const useAdminStore = defineStore('admin', () => {
  const orders = ref([])
  const products = ref([])
  const communities = ref([])
  const kinds = ref([]) // 商品種類
  // 目前檢視的社區：'all' 或社區 id
  const scope = ref(localStorage.getItem(SCOPE_KEY) || 'all')
  function setScope(v) {
    scope.value = v
    localStorage.setItem(SCOPE_KEY, v)
  }
  const current = computed(() => communities.value.find((c) => c.id === scope.value) || null)
  const communityName = (id) => communities.value.find((c) => c.id === id)?.name || ''
  // 依目前社區篩選的訂單（不含已取消；已取消的只在客戶紀錄裡當作歷史紀錄顯示）
  const scopedAll = computed(() =>
    scope.value === 'all' ? orders.value : orders.value.filter((o) => o.community_id === scope.value),
  )
  const scopedOrders = computed(() => scopedAll.value.filter((o) => o.status !== 'cancelled'))
  const loading = ref(false)
  const error = ref('')
  let loaded = false

  // 合併列印：成立的合併組跟著較早的出貨日；mergeOf(o) 回傳這筆所在的合併組（沒有合併＝null）
  const merges = computed(() => mergeIndex(orders.value))
  const mergeOf = (o) => merges.value.get(o.id) || null
  const validMerge = (o) => (mergeOf(o)?.valid ? mergeOf(o) : null)
  const shipDate = (o) => validMerge(o)?.date || o.delivery_date

  // 訂單只先載入近 2 個月（上個月 1 號起）＋所有還沒結清的月結訂單（前期未結、逾期提醒要用）
  // 看更早的月份、搜尋或打開客戶明細時，再用 ensureFrom / ensureAll 補載
  const defaultSince = () => {
    const n = new Date()
    return new Date(n.getFullYear(), n.getMonth() - 1, 1)
  }
  const loadedFrom = ref(null) // Date；null＝全部都載入了
  const loadingMore = ref(false)
  const mergeOrders = (...lists) => {
    const map = new Map()
    for (const list of lists) for (const o of list) map.set(o.id, o)
    return [...map.values()].sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  async function load(force = false) {
    if (loaded && !force) return
    loading.value = true
    error.value = ''
    try {
      // 重新載入時保留已經補載的範圍
      const from = loaded ? loadedFrom.value : defaultSince()
      const since = from ? from.toISOString() : null
      const [recent, oldUnpaid, p, c, k] = await Promise.all([
        fetchOrders({ since }),
        since ? fetchOrders({ before: since, unpaidMonthly: true }) : Promise.resolve([]),
        fetchAllProducts(),
        fetchCommunities(),
        fetchKinds().catch(() => []), // 種類只影響統計，讀不到時不擋住整個後台
      ])
      orders.value = mergeOrders(oldUnpaid, recent)
      products.value = p
      communities.value = c
      kinds.value = k
      loadedFrom.value = from
      // 記住的社區已不存在時回到全部
      if (scope.value !== 'all' && !communities.value.some((c) => c.id === scope.value)) setScope('all')
      loaded = true
    } catch (e) {
      error.value = '資料載入失敗，請稍後再試'
    } finally {
      loading.value = false
    }
  }

  // 確保 date（Date）之後的訂單都載入了；date 為 null＝全部
  let pending = Promise.resolve()
  function ensureFrom(date) {
    pending = pending.then(async () => {
      const from = loadedFrom.value
      if (!loaded || !from || (date && date >= from)) return
      loadingMore.value = true
      try {
        const older = await fetchOrders({ since: date ? date.toISOString() : null, before: from.toISOString() })
        orders.value = mergeOrders(older, orders.value)
        loadedFrom.value = date
      } catch {
        error.value = '較早的訂單載入失敗，請稍後再試'
      } finally {
        loadingMore.value = false
      }
    })
    return pending
  }
  const ensureAll = () => ensureFrom(null)

  // 回傳 { addedMonthly }：月結訂單確認時，客戶若還不在月結名單就自動加入
  async function setStatus(order, status) {
    const prev = order.status
    const prevAt = order.shipped_at
    order.status = status
    // 資料庫會自己記時間；這裡先同步，簽收單馬上就能帶入日期
    if (status !== prev) order.shipped_at = status === 'shipped' ? new Date().toISOString() : null
    try {
      await updateOrderStatus(order.id, status)
    } catch (e) {
      order.status = prev
      order.shipped_at = prevAt
      throw e
    }
    let addedMonthly = false
    if (status === 'confirmed' && prev === 'pending' && order.payment_method === 'monthly') {
      // 比對用：宅配＝電話、社區取貨＝戶別、辦公室＝訂購人（與月結客戶頁相同）
      const key = order.buyer_phone || order.unit || order.customer_name
      if (key)
        try {
          await saveMonthlyCustomer({
            community_id: order.community_id,
            match_key: key,
            phone: order.buyer_phone || '',
            note: `訂單 ${order.id} 確認時自動加入`,
          })
          addedMonthly = true
        } catch {
          // 已經在名單上（或加入失敗）就略過，不影響訂單確認
        }
    }
    return { addedMonthly }
  }

  const today = computed(() => isoDate(new Date()))
  const createdOn = (o) => isoDate(new Date(o.created_at))

  return {
    orders,
    products,
    communities,
    kinds,
    scope,
    setScope,
    current,
    communityName,
    scopedOrders,
    scopedAll,
    loading,
    loadedFrom,
    loadingMore,
    ensureFrom,
    ensureAll,
    error,
    load,
    setStatus,
    mergeOf,
    validMerge,
    shipDate,
    today,
    createdOn,
  }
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

// 客戶辨識：宅配訂單用訂購人電話；社區取貨用「社區＋戶別」（同一戶不同家人合併）；
// 辦公室（沒有戶別）用「社區＋訂購人」
export const customerKey = (o) =>
  o.buyer_phone
    ? `tel|${o.buyer_phone}`
    : o.unit
      ? `${o.community_id || o.community}|${o.sub_community || ''}|${o.unit}`
      : `${o.community_id || o.community}|name|${String(o.customer_name || '').replace(/\s/g, '').toLowerCase()}`

export const STATUS = {
  pending: { label: '待確認', tone: 'warn' },
  confirmed: { label: '已確認', tone: 'ok' },
  shipped: { label: '已出貨', tone: 'muted' },
  cancelled: { label: '已取消', tone: 'muted' },
}

// 某商品在某社區的設定（價格、數量留空時沿用商品預設）
export function stockOf(product, communityId) {
  const cp = product?.communities?.[communityId]
  const limit = cp?.stock_limit ?? product?.stock_limit ?? null
  const sold = cp?.sold || 0
  return {
    visible: !!cp?.is_visible,
    price: cp?.price ?? product?.price,
    limit,
    sold,
    left: limit == null ? null : limit - sold,
  }
}
