<script setup>
// 營運報表：以「標記已出貨」的月份計算
// 商品總營收 − 商品總成本 ＝ 毛利；再 − 手續費 − 其他開支 ＝ 淨利
import { computed, reactive, ref, watch } from 'vue'
import { useAdminStore } from '../../stores/admin'
import { pad } from '../../data/demoDb'
import { fetchShippedOrders, fetchExpenses, saveExpense, deleteExpense, refreshCosts } from '../../services/api'
import { summarize, breakdown } from '../../utils/report'
import { kindNamer } from '../../utils/kinds'
import { LINEPAY_FEE_RATE } from '../../config/pricing'
import { useToast } from '../useToast'
import AppIcon from '../../components/AppIcon.vue'
import BottomSheet from './BottomSheet.vue'
import MonthBars from './MonthBars.vue'

const store = useAdminStore()
const { toast } = useToast()
const now = new Date()
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
const month = ref(ym(now))
const months = Array.from({ length: 12 }, (_, i) => {
  const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
  return { value: ym(d), label: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` }
})
const parts = computed(() => month.value.split('-').map(Number))
const monthLabel = computed(() => `${parts.value[1]} 月`)
const start = (offset) => new Date(parts.value[0], parts.value[1] - 1 + offset, 1)

/* ---------- 載入：選的月份往前共 6 個月（趨勢用） ---------- */
const orders = ref([])
const expenses = ref([])
const loading = ref(true)
const failed = ref(false)
let seq = 0
async function load() {
  const my = ++seq
  loading.value = true
  failed.value = false
  try {
    const [o, e] = await Promise.all([
      fetchShippedOrders(start(-5).toISOString(), start(1).toISOString()),
      fetchExpenses(month.value),
    ])
    if (my !== seq) return
    orders.value = o
    expenses.value = e
  } catch {
    if (my === seq) failed.value = true
  } finally {
    if (my === seq) loading.value = false
  }
}
watch(month, load, { immediate: true })

/* ---------- 計算 ---------- */
const isAll = computed(() => store.scope === 'all')
const scoped = computed(() => (isAll.value ? orders.value : orders.value.filter((o) => o.community_id === store.scope)))
const monthOf = (o) => ym(new Date(o.shipped_at))
const monthOrders = computed(() => scoped.value.filter((o) => monthOf(o) === month.value))
// 單一社區只算那個社區的開支；共用開支只在「全部社區」計入
const monthExpenses = computed(() => (isAll.value ? expenses.value : expenses.value.filter((e) => e.community_id === store.scope)))
const sharedExpense = computed(() => expenses.value.filter((e) => !e.community_id).reduce((n, e) => n + e.amount, 0))
const costs = computed(() => new Map(store.products.map((p) => [p.id, p.cost])))
const currentCost = (id) => costs.value.get(id)

const r = computed(() => summarize(monthOrders.value, monthExpenses.value, currentCost))
const missing = computed(() => [...r.value.missing.values()])
const pct = (a, b) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '—')
const usd = (n) => `${n < 0 ? '−' : ''}$${Math.abs(Math.round(n)).toLocaleString('zh-TW')}`

// 出貨日期已經過了、卻還沒標記已出貨的訂單，不會算進報表
const unmarked = computed(() => store.scopedOrders.filter((o) => o.status !== 'shipped' && o.delivery_date < store.today).length)

/* 趨勢 */
const trendBy = ref('gross')
const trend = computed(() =>
  Array.from({ length: 6 }, (_, i) => {
    const d = start(i - 5)
    const s = summarize(scoped.value.filter((o) => monthOf(o) === ym(d)), [], currentCost)
    return { label: `${d.getMonth() + 1}月`, value: s[trendBy.value], current: i === 5 }
  }),
)

/* 排行 */
const rankBy = ref('product')
const rankTabs = computed(() => [
  { id: 'product', label: '商品' },
  { id: 'kind', label: '種類' },
  ...(isAll.value ? [{ id: 'community', label: '社區' }] : []),
])
watch(isAll, (v) => !v && rankBy.value === 'community' && (rankBy.value = 'product'))
const showAll = ref(false)
const ranking = computed(() => {
  const kindOf = kindNamer(store.products, store.kinds)
  const key = {
    product: (o, i) => ({ key: i.product_id, label: i.name }),
    kind: (o, i) => ({ key: kindOf(i), label: kindOf(i) }),
    community: (o) => ({ key: o.community_id, label: store.communityName(o.community_id) || o.community }),
  }[rankBy.value]
  return breakdown(monthOrders.value, currentCost, key)
})

/* ---------- 其他開支 ---------- */
const sheet = ref(false)
const busy = ref(false)
const form = reactive({ id: '', name: '', amount: '', community_id: null })
const formError = ref('')
function openExpense(e) {
  formError.value = ''
  Object.assign(form, {
    id: e?.id || '',
    name: e?.name || '',
    amount: e?.amount ?? '',
    community_id: e ? e.community_id : isAll.value ? null : store.scope,
  })
  sheet.value = true
}
async function submitExpense() {
  const amount = Number(form.amount)
  if (!form.name.trim()) return (formError.value = '請輸入開支名稱')
  if (!Number.isInteger(amount) || amount <= 0) return (formError.value = '請輸入金額（正整數）')
  busy.value = true
  try {
    await saveExpense({ id: form.id, month: month.value, community_id: form.community_id, name: form.name.trim(), amount })
    expenses.value = await fetchExpenses(month.value)
    sheet.value = false
    toast(form.id ? '開支已更新' : '已新增開支')
  } catch {
    formError.value = '儲存失敗，請再試一次'
  } finally {
    busy.value = false
  }
}
async function removeExpense() {
  if (!confirm(`確定刪除「${form.name}」？`)) return
  busy.value = true
  try {
    await deleteExpense(form.id)
    expenses.value = expenses.value.filter((e) => e.id !== form.id)
    sheet.value = false
    toast('開支已刪除')
  } catch {
    formError.value = '刪除失敗，請再試一次'
  } finally {
    busy.value = false
  }
}

/* ---------- 用目前成本重算 ---------- */
async function recalc() {
  const who = isAll.value ? '所有社區' : store.current?.name
  if (!confirm(`把${who} ${monthLabel.value}已出貨訂單的成本，全部改用商品目前的成本重算？\n原本記錄的成本會被覆蓋，無法復原。`)) return
  busy.value = true
  try {
    await refreshCosts(start(0).toISOString(), start(1).toISOString(), isAll.value ? null : store.scope)
    await load()
    toast('已用目前成本重算')
  } catch {
    toast('重算失敗，請再試一次')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div>
    <div class="bar">
      <label for="rm" class="sr-only">月份</label>
      <select id="rm" v-model="month" class="input month">
        <option v-for="m in months" :key="m.value" :value="m.value">{{ m.label }}</option>
      </select>
      <span class="basis">依標記已出貨的日期計算</span>
    </div>

    <p v-if="failed" class="panel empty">
      報表載入失敗
      <button type="button" class="btn soft" @click="load">重新載入</button>
    </p>
    <p v-else-if="loading" class="panel empty">載入中…</p>

    <template v-else>
      <p v-if="unmarked" class="note warn">有 {{ unmarked }} 筆訂單的出貨日期已過，但還沒標記「已出貨」，不會算進報表。</p>
      <p v-if="missing.length" class="note warn">
        {{ missing.length }} 樣商品沒有成本（{{ missing.map((m) => m.name).join('、') }}，營收 {{ usd(missing.reduce((n, m) => n + m.amount, 0)) }}），成本以 0 計算，毛利會偏高。請到商品管理補上成本。
      </p>

      <dl class="panel pl num">
        <div><dt>商品總營收</dt><dd>{{ usd(r.revenue) }}</dd></div>
        <div><dt>商品總成本</dt><dd>{{ usd(-r.cost) }}</dd></div>
        <div class="sum"><dt>毛利 <small>{{ pct(r.gross, r.revenue) }}</small></dt><dd>{{ usd(r.gross) }}</dd></div>
        <div><dt>手續費 <small>LINE Pay {{ (LINEPAY_FEE_RATE * 100).toFixed(1) }}%</small></dt><dd>{{ usd(-r.fee) }}</dd></div>
        <div><dt>其他開支</dt><dd>{{ usd(-r.expense) }}</dd></div>
        <div class="net" :class="{ loss: r.net < 0 }"><dt>淨利 <small>{{ pct(r.net, r.revenue) }}</small></dt><dd class="serif">{{ usd(r.net) }}</dd></div>
      </dl>
      <p v-if="r.shipping" class="hint under">另外收了宅配費 {{ usd(r.shipping) }}，沒有算進營收與淨利。</p>
      <p v-if="!isAll && sharedExpense" class="hint under">所有社區共用的開支 {{ usd(sharedExpense) }} 沒有分攤到單一社區，選「全部社區」才會計入。</p>

      <div class="stats four">
        <div class="panel stat"><p class="k">已出貨訂單</p><p class="v">{{ r.orders }}<small>筆</small></p></div>
        <div class="panel stat"><p class="k">平均每筆</p><p class="v">{{ r.orders ? usd(r.revenue / r.orders) : '—' }}</p></div>
        <div class="panel stat"><p class="k">已收款</p><p class="v">{{ usd(r.received) }}</p></div>
        <div class="panel stat"><p class="k">未收款</p><p class="v">{{ usd(r.due) }}</p></div>
      </div>

      <div class="head">
        <h2 class="section">其他開支</h2>
        <button type="button" class="btn soft" @click="openExpense()"><AppIcon name="plus" :size="16" /> 新增</button>
      </div>
      <ul v-if="monthExpenses.length" class="panel rows">
        <li v-for="e in monthExpenses" :key="e.id">
          <button type="button" class="exp" :aria-label="`編輯 ${e.name}`" @click="openExpense(e)">
            <span>{{ e.name }}<small v-if="isAll">{{ e.community_id ? store.communityName(e.community_id) : '所有社區共用' }}</small></span>
            <strong class="num">{{ usd(e.amount) }}</strong>
            <AppIcon name="chevron-right" :size="16" />
          </button>
        </li>
      </ul>
      <p v-else class="panel empty">{{ monthLabel }}還沒有其他開支，例如包材、運費、油錢。</p>

      <div class="head">
        <h2 class="section">近半年趨勢</h2>
        <div class="seg" role="group" aria-label="趨勢顯示">
          <button v-for="t in [{ id: 'gross', l: '毛利' }, { id: 'revenue', l: '營收' }]" :key="t.id" type="button" :class="{ on: trendBy === t.id }" :aria-pressed="trendBy === t.id" @click="trendBy = t.id">{{ t.l }}</button>
        </div>
      </div>
      <div class="panel pad"><MonthBars :rows="trend" :caption="trendBy === 'gross' ? '每月毛利' : '每月營收'" /></div>

      <div class="head">
        <h2 class="section">毛利排行</h2>
        <div class="seg" role="group" aria-label="排行依據">
          <button v-for="t in rankTabs" :key="t.id" type="button" :class="{ on: rankBy === t.id }" :aria-pressed="rankBy === t.id" @click="(rankBy = t.id), (showAll = false)">{{ t.label }}</button>
        </div>
      </div>
      <div v-if="ranking.length" class="panel table">
        <table>
          <thead><tr><th scope="col">名稱</th><th scope="col">件數</th><th scope="col">營收</th><th scope="col">毛利</th></tr></thead>
          <tbody class="num">
            <tr v-for="x in showAll ? ranking : ranking.slice(0, 8)" :key="x.key">
              <th scope="row">{{ x.label }}</th>
              <td>{{ x.qty }}</td>
              <td>{{ usd(x.revenue) }}</td>
              <td v-if="x.gross === null" class="na">缺成本</td>
              <td v-else><strong>{{ usd(x.gross) }}</strong><small>{{ pct(x.gross, x.revenue) }}</small></td>
            </tr>
          </tbody>
        </table>
        <button v-if="ranking.length > 8" type="button" class="more" @click="showAll = !showAll">{{ showAll ? '收合' : `顯示全部 ${ranking.length} 項` }}</button>
      </div>
      <p v-else class="panel empty">{{ monthLabel }}還沒有標記已出貨的訂單</p>

      <p class="hint foot">
        成本以標記「已出貨」當下的進貨成本為準，之後改成本不會影響過去的月份。成本填錯時，改好商品成本後可以
        <button type="button" class="link" :disabled="busy || !r.orders" @click="recalc">用目前成本重算{{ monthLabel }}</button>。
      </p>
    </template>

    <BottomSheet :open="sheet" :title="`${monthLabel}${form.id ? '編輯開支' : '新增開支'}`" @close="sheet = false">
      <form id="expense-form" novalidate @submit.prevent="submitExpense">
        <div class="field">
          <label for="ex-name">名稱</label>
          <input id="ex-name" v-model="form.name" class="input" maxlength="30" placeholder="例：包材、油錢、冷藏費" />
        </div>
        <div class="field">
          <label for="ex-amount">金額</label>
          <input id="ex-amount" v-model="form.amount" class="input num" type="number" inputmode="numeric" min="1" step="1" placeholder="500" />
        </div>
        <div class="field">
          <label for="ex-comm">屬於哪個社區</label>
          <select id="ex-comm" v-model="form.community_id" class="input">
            <option :value="null">所有社區共用</option>
            <option v-for="c in store.communities" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </div>
        <p v-if="formError" class="error" role="alert">{{ formError }}</p>
      </form>
      <template #footer>
        <button v-if="form.id" type="button" class="btn danger" :disabled="busy" aria-label="刪除開支" @click="removeExpense"><AppIcon name="trash" :size="18" /></button>
        <button type="submit" form="expense-form" class="btn primary grow" :disabled="busy">{{ busy ? '儲存中…' : '儲存' }}</button>
      </template>
    </BottomSheet>
  </div>
</template>

<style scoped>
.bar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}
.month {
  width: auto;
  border-radius: var(--radius-pill);
}
.basis {
  font-size: 0.82rem;
  color: var(--muted);
}
.note {
  margin: 0 0 12px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  font-size: 0.88rem;
  line-height: 1.6;
}
.note.warn {
  background: #fbf0dc;
  color: #6f4a0d;
}
.pl {
  margin: 0;
  padding: 6px 16px;
}
.pl > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 0;
}
.pl dt small {
  margin-left: 6px;
  color: var(--muted);
  font-size: 0.82rem;
  font-weight: 400;
}
.pl dd {
  margin: 0;
}
.pl .sum {
  border-top: 1px solid var(--line);
  font-weight: 700;
}
.pl .net {
  align-items: center;
  border-top: 1px solid var(--sand-3);
  font-weight: 700;
}
.pl .net dd {
  font-size: 1.7rem;
  color: var(--primary-ink);
}
.pl .net.loss dd {
  color: var(--danger);
}
.under {
  margin: 8px 4px 0;
}
.stats.four {
  margin-top: 14px;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 24px 0 10px;
}
.head .section {
  margin: 0;
}
.seg {
  display: inline-flex;
  gap: 2px;
  padding: 3px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
}
.seg button {
  min-height: 34px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--ink-soft);
}
.seg button.on {
  background: var(--surface);
  color: var(--primary-ink);
  box-shadow: 0 1px 3px rgba(90, 60, 35, 0.14);
}
.exp {
  display: grid;
  grid-template-columns: 1fr auto 16px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 52px;
  padding: 6px 14px;
  text-align: left;
}
.exp small {
  display: block;
  font-size: 0.8rem;
  color: var(--muted);
}
.pad {
  padding: 18px 16px;
}
.table {
  padding: 4px 14px;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.92rem;
}
thead th {
  padding: 10px 0;
  font-size: 0.82rem;
  font-weight: 400;
  color: var(--muted);
}
th,
td {
  padding: 10px 0 10px 8px;
  text-align: right;
  vertical-align: top;
  white-space: nowrap;
}
th:first-child {
  padding-left: 0;
  text-align: left;
  white-space: normal;
}
tbody tr {
  border-top: 1px solid var(--line);
}
tbody th {
  font-weight: 500;
}
td small {
  display: block;
  font-size: 0.78rem;
  color: var(--muted);
}
.na {
  color: var(--muted);
}
.more {
  width: 100%;
  min-height: 44px;
  border-top: 1px solid var(--line);
  color: var(--primary-ink);
  font-weight: 700;
  font-size: 0.9rem;
}
.foot {
  margin-top: 16px;
  line-height: 1.7;
}
.link {
  color: var(--primary-ink);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.link:disabled {
  opacity: 0.5;
}
</style>
