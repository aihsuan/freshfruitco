<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useAdminStore, customerKey, productTotals, sumQty, sumTotal } from '../stores/admin'
import { pad } from '../data/demoDb'
import AppIcon from '../components/AppIcon.vue'
import MonthBars from './components/MonthBars.vue'
import DonutChart from './components/DonutChart.vue'
import { kindNamer } from '../utils/kinds'
import MonthlyCustomers from './components/MonthlyCustomers.vue'
import ShippingLog from './components/ShippingLog.vue'

// 分頁：消費紀錄｜月結客戶｜宅配紀錄
const TABS = [
  { id: 'history', label: '消費紀錄' },
  { id: 'monthly', label: '月結客戶' },
  { id: 'shipping', label: '宅配紀錄' },
]
const TAB_KEY = 'ffc-admin-customers-tab'
const tab = ref(TABS.some((t) => t.id === sessionStorage.getItem(TAB_KEY)) ? sessionStorage.getItem(TAB_KEY) : 'history')
function setTab(id) {
  tab.value = id
  sessionStorage.setItem(TAB_KEY, id)
}

const store = useAdminStore()
const now = new Date()
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`

const keyword = ref('')
const month = ref(ym(now))
const selectedKey = ref('')
const detailEl = ref(null)

const months = Array.from({ length: 12 }, (_, i) => {
  const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
  return { value: ym(d), label: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` }
})

// 依客戶分組所有訂單
const byCustomer = computed(() => {
  const map = new Map()
  // 含已取消的訂單（保留紀錄）；金額、次數統計只算有效訂單
  for (const o of store.scopedAll) {
    const k = customerKey(o)
    // 宅配客戶以姓名＋電話顯示；社區取貨以戶別顯示；辦公室以訂購人顯示
    if (!map.has(k))
      map.set(k, {
        key: k,
        unit: o.buyer_phone ? o.buyer_name : o.unit ? `${o.sub_community ? o.sub_community + ' ' : ''}${o.unit}` : o.customer_name,
        phone: o.buyer_phone || '',
        community: o.community,
        nameSet: new Set(),
        orders: [],
      })
    const c = map.get(k)
    c.orders.push(o)
    if (!o.buyer_phone) {
      if (o.unit && o.customer_name) c.nameSet.add(o.customer_name)
    }
  }
  // 這一戶用過的姓名（有留才會有）
  for (const c of map.values()) c.names = [...c.nameSet].join('、')
  return map
})

// 只先載入近 2 個月的訂單：選更早的月份就補載到那個月；搜尋或打開客戶明細時載入全部（累計消費、趨勢要用）
watch(
  [month, keyword, selectedKey, () => store.loadedFrom],
  ([m, q, key]) => {
    if (q.trim() || key) store.ensureAll()
    else {
      const [y, mo] = m.split('-').map(Number)
      store.ensureFrom(new Date(y, mo - 1, 1))
    }
  },
  { immediate: true },
)

// created_at 是 UTC，轉成本地時間再取月份
const monthOf = (o) => ym(new Date(o.created_at))
const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, '')

const list = computed(() => {
  const q = norm(keyword.value)
  return [...byCustomer.value.values()]
    .map((c) => {
      const all = c.orders.filter((o) => monthOf(o) === month.value)
      const mo = all.filter((o) => o.status !== 'cancelled')
      return {
        ...c,
        monthAll: all.slice().sort((a, b) => b.created_at.localeCompare(a.created_at)),
        monthOrders: mo,
        count: mo.length,
        cancelled: all.length - mo.length,
        amount: sumTotal(mo),
      }
    })
    .filter((c) => (q ? norm(c.unit + c.names + c.phone).includes(q) : c.count > 0 || c.cancelled > 0))
    .sort((a, b) => b.amount - a.amount)
})

// 喜好：依件數，分商品或種類（全部歷史訂單，不含已取消）
const favBy = ref('product')
function favoritesOf(live) {
  const products = productTotals(live)
  if (favBy.value === 'product') return products.map((r) => ({ key: r.product_id, label: r.name, value: r.qty }))
  const kindOf = kindNamer(store.products, store.kinds)
  const map = new Map()
  for (const r of products) map.set(kindOf(r), (map.get(kindOf(r)) || 0) + r.qty)
  return [...map].map(([label, value]) => ({ key: label, label, value })).sort((a, b) => b.value - a.value)
}

const selected = computed(() => {
  const c = list.value.find((x) => x.key === selectedKey.value)
  if (!c) return null
  const live = c.orders.filter((o) => o.status !== 'cancelled')
  const [y, m] = month.value.split('-').map(Number)
  const trend = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m - 1 - (5 - i), 1)
    const key = ym(d)
    return {
      label: `${d.getMonth() + 1}月`,
      value: sumTotal(live.filter((o) => monthOf(o) === key)),
      current: i === 5,
    }
  })
  const recent = live.filter((o) => Date.now() - new Date(o.created_at) < 90 * 864e5).length
  const last = live.reduce((a, o) => (o.created_at > a ? o.created_at : a), '')
  return {
    ...c,
    trend,
    favorites: favoritesOf(live),
    badge: recent >= 6 ? '高回購客戶' : recent >= 2 ? '回購客戶' : '新客戶',
    last: last ? new Date(last).toLocaleDateString('zh-TW', { month: '2-digit', day: '2-digit' }) : '—',
    total: sumTotal(live),
  }
})

async function pick(c) {
  selectedKey.value = selectedKey.value === c.key ? '' : c.key
  await nextTick()
  if (selectedKey.value) detailEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <section>
    <h2 class="page-title serif">客戶紀錄</h2>

    <div class="tabs" role="tablist" aria-label="客戶紀錄分頁">
      <button
        v-for="t in TABS"
        :key="t.id"
        type="button"
        role="tab"
        class="tab"
        :class="{ on: tab === t.id }"
        :aria-selected="tab === t.id"
        @click="setTab(t.id)"
      >
        {{ t.label }}
      </button>
    </div>

    <MonthlyCustomers v-if="tab === 'monthly'" />
    <ShippingLog v-else-if="tab === 'shipping'" />

    <template v-else>
    <div class="filters">
      <div class="search">
        <AppIcon name="search" :size="18" class="s-icon" />
        <label for="cq" class="sr-only">搜尋客戶</label>
        <input id="cq" v-model="keyword" class="input" type="search" placeholder="搜尋戶別、姓名或電話" />
      </div>
      <label for="cm" class="sr-only">月份</label>
      <select id="cm" v-model="month" class="input month">
        <option v-for="m in months" :key="m.value" :value="m.value">{{ m.label }}</option>
      </select>
    </div>

    <div class="panel">
      <div class="thead" aria-hidden="true">
        <span>客戶</span><span class="r">訂購次數</span><span class="r">消費金額</span>
      </div>
      <ul v-if="list.length" class="rows">
        <li v-for="c in list" :key="c.key">
          <button type="button" class="row" :class="{ on: c.key === selectedKey }" :aria-expanded="c.key === selectedKey" @click="pick(c)">
            <span class="who">
              <strong>{{ c.unit }}</strong>
              <small v-if="c.phone" class="num">{{ c.phone }}</small>
              <small v-if="c.names">{{ c.names }}</small>
            </span>
            <span class="r num">{{ c.count }} 次<small v-if="c.cancelled" class="cx">取消 {{ c.cancelled }}</small></span>
            <span class="r num strong">${{ c.amount.toLocaleString('zh-TW') }}</span>
          </button>
        </li>
      </ul>
      <p v-else class="empty">{{ keyword ? `找不到包含「${keyword}」的客戶` : '這個月沒有客戶訂單' }}</p>
    </div>

    <Transition name="admin-fade">
      <article v-if="selected" ref="detailEl" :key="selected.key" class="panel detail">
        <header class="d-head">
          <span class="avatar"><AppIcon name="user" :size="26" /></span>
          <div class="d-name">
            <h3 class="serif">{{ selected.unit }}<small v-if="selected.phone" class="num phone"> {{ selected.phone }}</small></h3>
            <p>{{ selected.community }}{{ selected.names ? ` · ${selected.names}` : '' }}</p>
          </div>
          <span class="chip ok">{{ selected.badge }}</span>
        </header>

        <div class="stats three">
          <div class="stat soft">
            <p class="k">本月消費</p>
            <p class="v">${{ selected.amount.toLocaleString('zh-TW') }}</p>
          </div>
          <div class="stat soft">
            <p class="k">購買數量</p>
            <p class="v">{{ sumQty(selected.monthOrders) }}<small>件</small></p>
          </div>
          <div class="stat soft">
            <p class="k">購買次數</p>
            <p class="v">{{ selected.count }}<small>次</small></p>
          </div>
        </div>

        <h4 class="sub-title">近半年消費趨勢</h4>
        <MonthBars :rows="selected.trend" />

        <div class="fav-head">
          <h4 class="sub-title">喜好{{ favBy === 'product' ? '商品' : '種類' }}</h4>
          <div class="tabs small" role="group" aria-label="喜好分類方式">
            <button type="button" class="tab" :class="{ on: favBy === 'product' }" :aria-pressed="favBy === 'product'" @click="favBy = 'product'">商品</button>
            <button type="button" class="tab" :class="{ on: favBy === 'kind' }" :aria-pressed="favBy === 'kind'" @click="favBy = 'kind'">種類</button>
          </div>
        </div>
        <DonutChart v-if="selected.favorites.length" :rows="selected.favorites" :label="favBy === 'product' ? '喜好商品' : '喜好種類'" />
        <p v-else class="hint">還沒有有效訂單</p>
        <h4 class="sub-title">本月訂購紀錄</h4>
        <ul class="hist">
          <li v-for="o in selected.monthAll" :key="o.id" :class="{ cancelled: o.status === 'cancelled' }">
            <span class="num h-date">{{ new Date(o.created_at).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }) }}</span>
            <span class="h-items">
              <span class="num h-id">{{ o.id }}</span>
              {{ o.items.map((i) => `${i.name}×${i.qty}`).join('、') }}
            </span>
            <span class="num h-amt">${{ o.total.toLocaleString('zh-TW') }}</span>
            <span class="chip" :class="o.status === 'cancelled' ? 'muted' : 'ok'">{{ o.status === 'cancelled' ? '已取消' : '有效' }}</span>
          </li>
        </ul>
        <p class="meta">
          最近一次購買：<span class="num">{{ selected.last }}</span>　累計消費：<span class="num">${{ selected.total.toLocaleString('zh-TW') }}</span>
        </p>
      </article>
    </Transition>
    </template>
  </section>
</template>

<style scoped>
.page-title {
  margin: 12px 0 14px;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 14px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
}
.tab {
  flex: none;
  min-height: 38px;
  padding: 0 18px;
  border-radius: var(--radius-pill);
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--ink-soft);
  transition:
    background-color 180ms,
    color 180ms,
    box-shadow 180ms;
}
.tab.on {
  background: var(--surface);
  color: var(--primary-ink);
  box-shadow: 0 1px 3px rgba(90, 60, 35, 0.14);
}
.filters {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  margin-bottom: 14px;
}
.search {
  position: relative;
}
.search .input {
  padding-left: 40px;
  border-radius: var(--radius-pill);
}
.s-icon {
  position: absolute;
  left: 14px;
  top: 50%;
  translate: 0 -50%;
  color: var(--muted);
}
.month {
  width: auto;
  border-radius: var(--radius-pill);
  padding-right: 10px;
}

.thead,
.row {
  display: grid;
  grid-template-columns: 1fr 72px 96px;
  gap: 8px;
  align-items: center;
  padding: 0 14px;
}
.thead {
  min-height: 40px;
  font-size: 0.82rem;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.row {
  width: 100%;
  min-height: 60px;
  text-align: left;
  transition: background-color 160ms;
}
.row:hover {
  background: rgba(237, 228, 214, 0.5);
}
.row.on {
  background: var(--sand-1);
}
.who {
  display: grid;
}
.who small {
  font-size: 0.82rem;
  color: var(--muted);
}
.r {
  text-align: right;
}
.strong {
  font-weight: 700;
}

.detail {
  margin-top: 16px;
  padding: 16px;
  scroll-margin-top: 16px;
}
.d-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}
.avatar {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--sand-1);
  color: var(--ink-soft);
}
.d-name {
  flex: 1;
  min-width: 0;
}
.d-name h3 {
  margin: 0;
  font-size: 1.4rem;
}
.d-name .phone {
  margin-left: 8px;
  font-family: var(--font-sans);
  font-size: 0.9rem;
  color: var(--muted);
}
.d-name p {
  margin: 0;
  font-size: 0.85rem;
  color: var(--muted);
}
.stat.soft {
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.stat.soft .v {
  font-size: 1.35rem;
}
.stats.three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.sub-title {
  margin: 22px 0 10px;
  font-size: 1rem;
}
.fav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 18px 0 10px;
}
.fav-head .sub-title,
.fav-head .tabs {
  margin: 0;
}
.tabs.small .tab {
  min-height: 34px;
  padding: 0 14px;
  font-size: 0.88rem;
}
.cx {
  display: block;
  font-size: 0.74rem;
  color: var(--muted);
}
.hist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}
.hist li {
  display: grid;
  grid-template-columns: 40px 1fr auto auto;
  gap: 8px;
  align-items: center;
  font-size: 0.88rem;
}
.h-items {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-soft);
}
.h-id {
  margin-right: 4px;
  color: var(--muted);
  font-size: 0.8rem;
}
.hist li.cancelled .h-items,
.hist li.cancelled .h-amt {
  text-decoration: line-through;
  color: var(--muted);
}
.meta {
  margin: 14px 0 0;
  font-size: 0.88rem;
  color: var(--muted);
}
</style>
