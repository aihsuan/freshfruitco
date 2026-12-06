<script setup>
import { computed, nextTick, ref } from 'vue'
import { useAdminStore, customerKey, productTotals, sumQty, sumTotal } from '../stores/admin'
import { pad } from '../data/demoDb'
import AppIcon from '../components/AppIcon.vue'
import MonthBars from './components/MonthBars.vue'
import MonthlyCustomers from './components/MonthlyCustomers.vue'

// 分頁：消費紀錄｜月結客戶（之後可再加其他分析）
const TABS = [
  { id: 'history', label: '消費紀錄' },
  { id: 'monthly', label: '月結客戶' },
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
  for (const o of store.scopedOrders) {
    const k = customerKey(o)
    // 宅配客戶以姓名＋電話顯示；社區取貨以戶別顯示；辦公室以訂購人顯示（部門放在下方）
    if (!map.has(k))
      map.set(k, {
        key: k,
        unit: o.buyer_phone ? o.buyer_name : o.unit || o.customer_name,
        phone: o.buyer_phone || '',
        community: o.community,
        nameSet: new Set(),
        orders: [],
      })
    const c = map.get(k)
    c.orders.push(o)
    if (!o.buyer_phone) {
      if (o.unit && o.customer_name) c.nameSet.add(o.customer_name)
      if (!o.unit && o.department) c.nameSet.add(o.department)
    }
  }
  // 這一戶用過的姓名（有留才會有）
  for (const c of map.values()) c.names = [...c.nameSet].join('、')
  return map
})

// created_at 是 UTC，轉成本地時間再取月份
const monthOf = (o) => ym(new Date(o.created_at))
const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, '')

const list = computed(() => {
  const q = norm(keyword.value)
  return [...byCustomer.value.values()]
    .map((c) => {
      const mo = c.orders.filter((o) => monthOf(o) === month.value)
      return { ...c, monthOrders: mo, count: mo.length, amount: sumTotal(mo) }
    })
    .filter((c) => (q ? norm(c.unit + c.names + c.phone).includes(q) : c.count > 0))
    .sort((a, b) => b.amount - a.amount)
})

const selected = computed(() => {
  const c = list.value.find((x) => x.key === selectedKey.value)
  if (!c) return null
  const [y, m] = month.value.split('-').map(Number)
  const trend = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(y, m - 1 - (5 - i), 1)
    const key = ym(d)
    return {
      label: `${d.getMonth() + 1}月`,
      value: sumTotal(c.orders.filter((o) => monthOf(o) === key)),
      current: i === 5,
    }
  })
  const recent = c.orders.filter((o) => Date.now() - new Date(o.created_at) < 90 * 864e5).length
  const last = c.orders.reduce((a, o) => (o.created_at > a ? o.created_at : a), '')
  return {
    ...c,
    trend,
    favorites: productTotals(c.orders).slice(0, 3),
    badge: recent >= 6 ? '高回購客戶' : recent >= 2 ? '回購客戶' : '新客戶',
    last: last ? new Date(last).toLocaleDateString('zh-TW', { month: '2-digit', day: '2-digit' }) : '—',
    total: sumTotal(c.orders),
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

    <template v-else>
    <div class="filters">
      <div class="search">
        <AppIcon name="search" :size="18" class="s-icon" />
        <label for="cq" class="sr-only">搜尋客戶</label>
        <input id="cq" v-model="keyword" class="input" type="search" placeholder="搜尋戶別、姓名、部門或電話" />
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
            <span class="r num">{{ c.count }} 次</span>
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

        <h4 class="sub-title">喜好商品</h4>
        <ul class="fav">
          <li v-for="(f, i) in selected.favorites" :key="f.product_id" class="chip" :class="i === 0 ? 'ok' : 'muted'">
            {{ f.name }} · {{ f.qty }} 件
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
.fav {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0;
  padding: 0;
}
.meta {
  margin: 14px 0 0;
  font-size: 0.88rem;
  color: var(--muted);
}
</style>
