<script setup>
import { computed, ref, watch } from 'vue'
import { useAdminStore, productTotals, sumQty, sumTotal } from '../stores/admin'
import { isoDate } from '../data/demoDb'
import { fullAddress } from '../data/twDistricts'
import { useToast } from './useToast'
import AppIcon from '../components/AppIcon.vue'
import OrderRow from './components/OrderRow.vue'
import PrintSheet from './components/PrintSheet.vue'
import { collectOf, isOpen, usePrint } from './usePrint'
import { markOrdersPaid } from '../services/api'
import { needsShip, shipsToOther, slotLabel } from '../utils/shipping'

const store = useAdminStore()
const { toast } = useToast()

const now = new Date()
const view = ref(new Date(now.getFullYear(), now.getMonth(), 1))
const selected = ref('')

// 依出貨日期分組
const byDate = computed(() => {
  const map = {}
  // 合併列印的訂單跟著較早的那天出貨
  for (const o of store.scopedOrders) (map[store.shipDate(o)] ||= []).push(o)
  return map
})

// 預設選最近一個（今天以後）有出貨的日期
watch(
  byDate,
  (m) => {
    if (selected.value) return
    const next = Object.keys(m)
      .filter((d) => d >= store.today)
      .sort()[0]
    selected.value = next || store.today
    if (next) {
      const d = new Date(next)
      view.value = new Date(d.getFullYear(), d.getMonth(), 1)
    }
  },
  { immediate: true },
)

const weekdays = ['日', '一', '二', '三', '四', '五', '六']
const monthLabel = computed(() => `${view.value.getFullYear()} 年 ${view.value.getMonth() + 1} 月`)
const cells = computed(() => {
  const y = view.value.getFullYear()
  const m = view.value.getMonth()
  const first = new Date(y, m, 1).getDay()
  const days = new Date(y, m + 1, 0).getDate()
  const out = Array.from({ length: first }, () => null)
  for (let d = 1; d <= days; d++) {
    const iso = isoDate(new Date(y, m, d))
    out.push({ d, iso, count: byDate.value[iso]?.length || 0 })
  }
  return out
})

// 只先載入近 2 個月的訂單：翻到更早的月份時補載（多抓前一個月，涵蓋提早下單的）
watch(
  [view, () => store.loadedFrom],
  ([v]) => store.ensureFrom(new Date(v.getFullYear(), v.getMonth() - 1, 1)),
  { immediate: true },
)

function shift(n) {
  view.value = new Date(view.value.getFullYear(), view.value.getMonth() + n, 1)
}

const dayOrders = computed(() =>
  (byDate.value[selected.value] || [])
    .slice()
    .sort((a, b) =>
      `${a.sub_community || ''} ${a.unit || a.customer_name || ''}`.localeCompare(`${b.sub_community || ''} ${b.unit || b.customer_name || ''}`, 'zh-Hant'),
    ),
)
// 備貨只算還沒出貨的（例如客人提前取走的就不再抓）
const openOrders = computed(() => dayOrders.value.filter(isOpen))
// 社區／辦公室送達的，與要宅配寄出的分開列
const orderGroups = computed(() =>
  [
    { id: 'pickup', label: '社區／辦公室', list: dayOrders.value.filter((o) => !needsShip(o)) },
    { id: 'ship', label: '宅配', list: dayOrders.value.filter(needsShip) },
  ].filter((g) => g.list.length),
)
// 原本是這天出貨、但合併到其他天的：另外列出來提醒，不算進這天的備貨與列印
const movedOrders = computed(() =>
  store.scopedOrders.filter((o) => o.delivery_date === selected.value && store.shipDate(o) !== selected.value),
)
const goneOrders = computed(() => dayOrders.value.filter((o) => !isOpen(o)))
// 下單時的單價（水果秤重要抓在單價左右）；各社區價格不同時分開列：[{ price, qty }]
function pricesOf(id) {
  const m = new Map()
  for (const o of openOrders.value)
    for (const i of o.items) if (i.product_id === id) m.set(i.price, (m.get(i.price) || 0) + i.qty)
  return [...m].map(([price, qty]) => ({ price, qty })).sort((a, b) => a.price - b.price)
}
// 抓貨用：商品＋規格＋數量。訂單沒有存規格，用商品目前的規格（商品已刪除就留空）
const demand = computed(() => {
  const specs = new Map(store.products.map((p) => [p.id, p.spec]))
  return productTotals(openOrders.value).map((r) => ({ ...r, spec: specs.get(r.product_id) || '', prices: pricesOf(r.product_id) }))
})
const selLabel = computed(() => {
  if (!selected.value) return ''
  const [, m, d] = selected.value.split('-')
  return `${m}/${d}`
})

// 列印：總覽旁的按鈕印整天（抓貨清單＋簽收單＋出貨單）；各區塊的按鈕只印那一種
const { state: printing, pickOf, printOne } = usePrint()
const printOpen = ref(false)
const printMode = ref('all')
function openPrint(mode) {
  printMode.value = mode
  printOpen.value = true
}

// 備貨清單的一行客戶明細；宅配的印收件人、地址、寄件人
const detailLine = (o) => {
  const items = o.items.map((i) => `${i.name}×${i.qty}`).join('、')
  if (needsShip(o)) {
    const r = o.has_recipient
      ? `${o.recipient_name} ${o.recipient_phone} ${fullAddress(o.recipient_city, o.recipient_district, o.recipient_address)}`
      : `${o.buyer_name} ${o.buyer_phone} ${fullAddress(o.buyer_city, o.buyer_district, o.buyer_address)}`
    const tail = `${o.ship_slot ? `（希望${slotLabel(o.ship_slot)}送達）` : ''}${o.sender_name ? `（寄件 ${o.sender_name} ${o.sender_phone}）` : ''}${shipsToOther(o) ? `（訂購 ${[o.sub_community, o.unit, o.customer_name].filter(Boolean).join(' ')}）` : ''}`
    return `${r}${tail}：${items}${o.note ? `（備註：${o.note}）` : ''}`
  }
  const who = o.unit
    ? `${o.sub_community ? o.sub_community + ' ' : ''}${o.unit}${o.customer_name ? ' ' + o.customer_name : ''}`
    : `${o.customer_name}${o.deliver_by ? `（${o.deliver_by} 前送達）` : ''}`
  return `${who}：${items}${o.note ? `（備註：${o.note}）` : ''}`
}
// 代收貨款清單：給櫃檯對個別客戶收錢，依子社區（或社區）分區；一筆訂單一行，不合併
// 只算還沒出貨、要送到社區或辦公室的訂單；月結（月底結帳）與宅配不列
const usd = (n) => `$${Number(n || 0).toLocaleString('en-US')}`
function collectLines() {
  const areas = new Map()
  for (const o of openOrders.value) {
    const area = o.sub_community || store.communityName(o.community_id) || o.community
    if (!areas.has(area)) areas.set(area, [])
    areas.get(area).push(o)
  }
  let total = 0
  let count = 0
  const body = []
  for (const [area, list] of [...areas].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant'))) {
    const { due, paid, sum } = collectOf(list, (o) => store.validMerge(o)?.lead || o.id)
    if (!due.length && !paid.length) continue
    total += sum
    count += due.length
    body.push(
      '',
      `▍${area}　應收 ${usd(sum)}（${due.length} 筆）`,
      ...due.map((x) => `${x.who}　${usd(x.total)}　${x.id}`),
      ...(paid.length ? ['－ 已付款，不用收 －', ...paid.map((x) => `${x.who}　${x.id}`)] : []),
    )
  }
  return body.length ? ['', `【${selLabel.value} 代收貨款】共 ${count} 筆，應收 ${usd(total)}`, ...body] : []
}

// 一鍵：這天的訂單全部標記已出貨／已付款（月結是月底結帳，不標記付款）
const bulkBusy = ref(false)
const unpaidOrders = computed(() => dayOrders.value.filter((o) => o.payment_status !== 'paid' && o.payment_method !== 'monthly'))
async function shipAll() {
  const list = openOrders.value
  if (!confirm(`把 ${selLabel.value} 還沒出貨的 ${list.length} 筆訂單全部標記「已出貨」？`)) return
  bulkBusy.value = true
  let done = 0
  try {
    for (const o of list) {
      await store.setStatus(o, 'shipped')
      done++
    }
    toast(`已標記 ${done} 筆已出貨`)
  } catch {
    toast(`已標記 ${done} 筆，其餘更新失敗，請再試一次`)
  } finally {
    bulkBusy.value = false
  }
}
async function payAll() {
  const list = unpaidOrders.value
  const sum = list.reduce((n, o) => n + o.total, 0)
  if (!confirm(`把 ${selLabel.value} 待付款的 ${list.length} 筆訂單（共 $${sum.toLocaleString('en-US')}）全部標記「已付款」？\n月結訂單不會標記。`)) return
  bulkBusy.value = true
  try {
    await markOrdersPaid(list.map((o) => o.id))
    const at = new Date().toISOString()
    for (const o of list) Object.assign(o, { payment_status: 'paid', paid_at: at })
    toast(`已標記 ${list.length} 筆已付款`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    bulkBusy.value = false
  }
}

// 備貨清單：複製成純文字，方便貼到 LINE 或傳給倉庫
async function copyList() {
  if (!openOrders.value.length) return toast('這天已全部出貨，沒有要備貨的商品')
  const pickup = openOrders.value.filter((o) => !needsShip(o))
  const ship = openOrders.value.filter(needsShip)
  const lines = [
    `【${selLabel.value} 備貨清單】共 ${openOrders.value.length} 筆、${sumQty(openOrders.value)} 件`,
    ...demand.value.map((r) => `・${r.name}${r.spec ? `（${r.spec}）` : ''} × ${r.qty}`),
    ...(pickup.length ? ['', '【客戶明細】', ...pickup.map(detailLine)] : []),
    ...(ship.length ? ['', '【宅配】', ...ship.map(detailLine)] : []),
    ...collectLines(),
  ]
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    toast('已複製備貨清單')
  } catch {
    toast('複製失敗，請手動選取')
  }
}
</script>

<template>
  <section>
    <div class="month-row">
      <h2 class="page-title serif num">{{ monthLabel }}</h2>
      <div class="nav">
        <button type="button" class="icon-btn" aria-label="上個月" @click="shift(-1)">
          <AppIcon name="chevron-left" :size="20" />
        </button>
        <button type="button" class="icon-btn" aria-label="下個月" @click="shift(1)">
          <AppIcon name="chevron-right" :size="20" />
        </button>
      </div>
    </div>
    <p class="hint">點選日期查看當日出貨與備貨需求</p>

    <div class="panel cal">
      <div class="grid head" aria-hidden="true">
        <span v-for="w in weekdays" :key="w">{{ w }}</span>
      </div>
      <div class="grid" role="grid" :aria-label="monthLabel">
        <template v-for="(c, i) in cells" :key="i">
          <span v-if="!c" />
          <button
            v-else
            type="button"
            class="day"
            :class="{ has: c.count, on: c.iso === selected, today: c.iso === store.today }"
            :aria-pressed="c.iso === selected"
            :aria-label="`${c.d} 日${c.count ? `，${c.count} 筆出貨` : ''}`"
            @click="selected = c.iso"
          >
            <span class="d num">{{ c.d }}</span>
            <span v-if="c.count" class="n num">{{ c.count }} 筆</span>
          </button>
        </template>
      </div>
    </div>

    <div class="overview-head">
      <h2 class="section num">{{ selLabel }} 總覽</h2>
      <div v-if="dayOrders.length" class="btns">
        <button type="button" class="btn soft" @click="copyList"><AppIcon name="copy" :size="18" /> 備貨清單</button>
        <button type="button" class="btn primary" @click="openPrint('all')"><AppIcon name="printer" :size="18" /> 列印</button>
      </div>
    </div>

    <template v-if="dayOrders.length">
      <div class="stats three">
        <div class="panel stat">
          <p class="k">出貨訂單</p>
          <p class="v">{{ dayOrders.length }}<small>筆</small></p>
        </div>
        <div class="panel stat">
          <p class="k">商品總數</p>
          <p class="v">{{ sumQty(dayOrders) }}<small>件</small></p>
        </div>
        <div class="panel stat wide">
          <p class="k">訂單金額</p>
          <p class="v">${{ sumTotal(dayOrders).toLocaleString('zh-TW') }}</p>
        </div>
      </div>

      <div class="overview-head">
        <h2 class="section">當日商品需求統計</h2>
        <button type="button" class="btn soft" :disabled="printing.busy || !demand.length" aria-label="列印抓貨清單" @click="printOne(pickOf(selected, openOrders, demand), '抓貨清單')">
          <AppIcon name="printer" :size="16" /> 抓貨清單
        </button>
      </div>
      <p v-if="goneOrders.length" class="hint gone num">
        {{ openOrders.length ? `已出貨 ${goneOrders.length} 筆、${sumQty(goneOrders)} 件，未列入` : '這天已全部出貨' }}
      </p>
      <table v-if="demand.length" class="panel table">
        <thead>
          <tr><th scope="col">商品</th><th scope="col">規格</th><th scope="col" class="r">數量</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in demand" :key="r.product_id">
            <td>{{ r.name }}</td>
            <td class="spec">{{ r.spec || '—' }}</td>
            <td class="r num"><strong>{{ r.qty }}</strong> 件</td>
          </tr>
        </tbody>
      </table>

      <div class="overview-head">
        <h2 class="section">對應客戶清單 <small class="progress num">已出貨 {{ goneOrders.length }} / {{ dayOrders.length }}</small></h2>
        <div class="btns">
          <button type="button" class="btn soft" aria-label="列印簽收單" @click="openPrint('signs')"><AppIcon name="printer" :size="16" /> 簽收單</button>
          <button type="button" class="btn soft" aria-label="列印出貨單" @click="openPrint('slips')"><AppIcon name="printer" :size="16" /> 出貨單</button>
        </div>
      </div>
      <div class="bulk">
        <button type="button" class="btn soft" @click="openPrint('amount')"><AppIcon name="printer" :size="16" /> 含金額出貨單</button>
        <button type="button" class="btn soft" :disabled="bulkBusy || !openOrders.length" @click="shipAll"><AppIcon name="check" :size="16" /> 全部已出貨</button>
        <button type="button" class="btn soft" :disabled="bulkBusy || !unpaidOrders.length" @click="payAll"><AppIcon name="check" :size="16" /> 全部已付款</button>
      </div>
      <template v-for="g in orderGroups" :key="g.id">
        <h3 v-if="orderGroups.length > 1" class="group num">{{ g.label }}<small>{{ g.list.length }} 筆</small></h3>
        <ul class="panel rows">
          <OrderRow v-for="o in g.list" :key="o.id" :order="o" meta="items" quick-merge />
        </ul>
      </template>
    </template>
    <p v-else class="panel empty">這天沒有出貨訂單</p>

    <template v-if="movedOrders.length">
      <h3 class="group num">已合併到其他天出貨<small>{{ movedOrders.length }} 筆</small></h3>
      <ul class="panel rows">
        <OrderRow v-for="o in movedOrders" :key="o.id" :order="o" meta="items" quick-merge />
      </ul>
    </template>

    <PrintSheet :open="printOpen" :date="selected" :label="selLabel" :orders="dayOrders" :demand="demand" :mode="printMode" @close="printOpen = false" />
  </section>
</template>

<style scoped>
.month-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12px;
}
.page-title {
  margin: 0;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.nav {
  display: flex;
  gap: 6px;
}
.icon-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 1px solid var(--line);
  background: var(--surface);
}
.icon-btn:active {
  background: var(--sand-1);
}
.group {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 14px 0 8px;
  font-size: 1rem;
}
.group small {
  color: var(--muted);
  font-weight: 500;
}
.hint {
  margin: 4px 0 14px;
  color: var(--muted);
  font-size: 0.9rem;
}

.cal {
  padding: 10px 8px 12px;
}
.grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
}
.grid.head span {
  padding: 6px 0;
  text-align: center;
  font-size: 0.8rem;
  color: var(--muted);
}
.day {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 1px;
  min-height: 54px;
  border-radius: 12px;
  border: 1.5px solid transparent;
  color: var(--ink-soft);
  transition:
    background-color 160ms,
    border-color 160ms,
    transform 120ms;
}
.day:active {
  transform: scale(0.95);
}
.day .d {
  font-size: 1rem;
}
.day .n {
  font-size: 0.7rem;
  color: var(--primary-ink);
  font-weight: 700;
}
.day.has {
  background: var(--sand-1);
  color: var(--ink);
}
.day.today .d {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.day.on {
  background: var(--sand-2);
  border-color: var(--primary);
}

.bulk {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: -4px 0 12px;
}
.overview-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.overview-head > .btn,
.btns {
  flex: none;
  margin-top: 16px;
}
.btns {
  display: flex;
  gap: 8px;
}
.overview-head .btn {
  padding-inline: 14px;
}
.progress {
  display: block;
  font-family: var(--font-sans);
  font-size: 0.85rem;
  font-weight: 400;
  letter-spacing: 0;
  color: var(--muted);
}
.stats.three .wide {
  grid-column: 1 / -1;
}
@media (min-width: 720px) {
  .stats.three .wide {
    grid-column: auto;
  }
}

.table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  overflow: hidden;
}
.table th,
.table td {
  padding: 12px 16px;
  text-align: left;
}
.table th {
  font-size: 0.85rem;
  font-weight: 500;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.table tr + tr td {
  border-top: 1px solid var(--line);
}
.table .spec {
  color: var(--ink-soft);
}
.table th + th,
.table td + td {
  padding-left: 0;
}
.table .r {
  text-align: right;
  white-space: nowrap;
}
</style>
