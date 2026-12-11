<script setup>
// 宅配紀錄：要宅配寄出的訂單（寄件對象、地址、運費），依出貨月份列出，方便跟物流對單
// 資料就是訂單本身；訂購人、運費仍算在原本的客戶，取消的訂單也保留在這裡
import { computed, ref, watch } from 'vue'
import { useAdminStore, STATUS } from '../../stores/admin'
import { pad } from '../../data/demoDb'
import { fullAddress } from '../../data/twDistricts'
import { needsShip, slotLabel } from '../../utils/shipping'
import { csvText, saveCsv, toCsv } from '../../utils/csv'
import { money } from '../../utils/format'
import { useToast } from '../useToast'
import AppIcon from '../../components/AppIcon.vue'

const store = useAdminStore()
const { toast } = useToast()
const now = new Date()
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
const month = ref(ym(now))
const keyword = ref('')
// 出貨日期可能在下個月，所以多一個月可選
const months = Array.from({ length: 13 }, (_, i) => {
  const d = new Date(now.getFullYear(), now.getMonth() + 1 - i, 1)
  return { value: ym(d), label: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` }
})
// 選更早的月份時補載（多抓前一個月，涵蓋提早下單的）
watch(
  [month, () => store.loadedFrom],
  ([m]) => {
    const [y, mo] = m.split('-').map(Number)
    store.ensureFrom(new Date(y, mo - 2, 1))
  },
  { immediate: true },
)

const md = (iso) => {
  const d = new Date(iso.length === 10 ? `${iso}T00:00` : iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}
const norm = (s) => String(s || '').toLowerCase().replace(/[\s-]/g, '')
const list = computed(() => {
  const q = norm(keyword.value)
  return store.scopedAll
    .filter((o) => needsShip(o) && o.delivery_date?.startsWith(month.value))
    .map((o) => {
      const r = o.has_recipient ? 'recipient' : 'buyer'
      const community = o.sub_community || store.communityName(o.community_id) || o.community
      return {
        o,
        to: o[`${r}_name`],
        phone: o[`${r}_phone`] || '',
        address: fullAddress(o[`${r}_city`], o[`${r}_district`], o[`${r}_address`]),
        by: [community, o.unit, o.buyer_name || o.customer_name].filter(Boolean).join(' '),
        from: o.sender_name || o.buyer_name || '',
        fromPhone: o.sender_phone || o.buyer_phone || '',
        items: o.items.map((i) => `${i.name} × ${i.qty}`).join('、'),
        qty: o.items.reduce((n, i) => n + i.qty, 0),
        live: o.status !== 'cancelled',
      }
    })
    .filter((x) => !q || norm(`${x.o.id}${x.to}${x.phone}${x.from}${x.fromPhone}${x.by}${x.address}`).includes(q))
    .sort((a, b) => b.o.delivery_date.localeCompare(a.o.delivery_date) || a.o.id.localeCompare(b.o.id))
})
const live = computed(() => list.value.filter((x) => x.live))
const feeTotal = computed(() => live.value.reduce((n, x) => n + (x.o.shipping_fee || 0), 0))

function download() {
  const rows = [
    ['出貨日期', '訂單編號', '狀態', '實際出貨', '收件人', '收件電話', '寄送地址', '希望時段', '商品', '件數', '運費', '寄件人', '寄件電話', '訂購人', '備註'],
    ...list.value.map((x) => [
      x.o.delivery_date,
      x.o.id,
      STATUS[x.o.status].label,
      x.o.shipped_at ? md(x.o.shipped_at) : '',
      x.to,
      csvText(x.phone),
      x.address,
      slotLabel(x.o.ship_slot),
      x.items,
      x.qty,
      x.o.shipping_fee || 0,
      x.from,
      csvText(x.fromPhone),
      x.by,
      x.o.note || '',
    ]),
  ]
  saveCsv(toCsv(rows), `宅配紀錄_${month.value.replace('-', '')}_${store.current?.name || '全部社區'}.csv`)
  toast('已下載宅配紀錄 CSV')
}
</script>

<template>
  <div>
    <div class="filters">
      <div>
        <label for="sq" class="sr-only">搜尋宅配紀錄</label>
        <input id="sq" v-model="keyword" class="input" type="search" placeholder="搜尋姓名、電話、戶別或單號" />
      </div>
      <label for="sm" class="sr-only">出貨月份</label>
      <select id="sm" v-model="month" class="input month">
        <option v-for="m in months" :key="m.value" :value="m.value">{{ m.label }}</option>
      </select>
    </div>

    <div class="sum-row">
      <p class="num">共 <strong>{{ live.length }}</strong> 筆宅配，運費合計 <strong>{{ money(feeTotal) }}</strong></p>
      <button type="button" class="btn soft" :disabled="!list.length" @click="download"><AppIcon name="upload" :size="16" class="dl" /> 下載 CSV</button>
    </div>

    <ul v-if="list.length" class="panel log">
      <li v-for="x in list" :key="x.o.id" :class="{ off: !x.live }">
        <p class="head">
          <span class="num date">{{ md(x.o.delivery_date) }} 出貨</span>
          <span class="num id">{{ x.o.id }}</span>
          <span class="chip" :class="STATUS[x.o.status].tone">{{ STATUS[x.o.status].label }}{{ x.o.status === 'shipped' && x.o.shipped_at ? ` ${md(x.o.shipped_at)}` : '' }}</span>
        </p>
        <p v-if="x.from" class="from"><span class="tagx">寄</span>{{ x.from }}　<a class="num tel" :href="`tel:${x.fromPhone}`">{{ x.fromPhone }}</a></p>
        <p class="to">
          <span class="tagx">收</span><strong>{{ x.to }}</strong>　<a class="num tel" :href="`tel:${x.phone}`">{{ x.phone }}</a>
          <span v-if="x.o.ship_slot" class="slot">希望{{ slotLabel(x.o.ship_slot) }}送達</span>
        </p>
        <p>{{ x.address }}</p>
        <p class="sub">{{ x.items }}</p>
        <p class="sub foot">
          <span>訂購：{{ x.by }}</span>
          <span class="num">運費 {{ x.o.shipping_fee ? money(x.o.shipping_fee) : '免運' }}</span>
        </p>
      </li>
    </ul>
    <p v-else class="panel empty">{{ keyword ? `找不到包含「${keyword}」的宅配` : '這個月沒有宅配訂單' }}</p>
    <p class="hint">依出貨日期分月。運費已算在訂購人的訂單金額裡，取消的訂單會保留但不列入合計。</p>
  </div>
</template>

<style scoped>
.filters {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
  margin-bottom: 12px;
}
.filters .input {
  border-radius: var(--radius-pill);
}
.month {
  width: auto;
  padding-right: 10px;
}
.sum-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.sum-row p {
  margin: 0;
  font-size: 0.95rem;
}
.sum-row .btn {
  flex: none;
}
.dl {
  transform: rotate(180deg);
}
.log {
  list-style: none;
  margin: 0 0 12px;
  padding: 0 14px;
}
.log li {
  padding: 14px 0;
}
.log li + li {
  border-top: 1px solid var(--line);
}
.log p {
  margin: 0 0 4px;
  line-height: 1.5;
}
.log li.off > :not(.head) {
  opacity: 0.5;
}
.head {
  display: flex;
  align-items: center;
  gap: 10px;
}
.date {
  font-weight: 700;
}
.id {
  flex: 1;
  color: var(--muted);
  font-size: 0.88rem;
}
.tagx {
  display: inline-grid;
  place-items: center;
  width: 22px;
  height: 22px;
  margin-right: 8px;
  border-radius: 6px;
  background: var(--sand-1);
  color: var(--ink-soft);
  font-size: 0.78rem;
  font-weight: 700;
}
.to strong {
  font-size: 1.08rem;
}
.tel {
  color: var(--primary-ink);
}
.slot {
  margin-left: 8px;
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  color: var(--ink-soft);
  font-size: 0.8rem;
  white-space: nowrap;
}
.log .sub {
  color: var(--ink-soft);
  font-size: 0.9rem;
}
.log .foot {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin: 0;
}
.foot .num {
  flex: none;
}
.empty {
  padding: 28px 14px;
  text-align: center;
  color: var(--muted);
}
</style>
