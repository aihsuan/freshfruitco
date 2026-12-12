<script setup>
// 列印當日單據：勾選抓貨清單、簽收單與出貨單，依序送到出單機
// 同一個地點先印簽收單、再印該地點的出貨單，撕下來就是一疊
import { computed, ref, watch } from 'vue'
import { collectOf, isOpen, usePrint } from '../usePrint'
import { missingChars } from '../../lib/printer'
import { needsShip } from '../../utils/shipping'
import BottomSheet from './BottomSheet.vue'

const props = defineProps({
  open: Boolean,
  date: { type: String, required: true }, // YYYY-MM-DD
  label: { type: String, required: true }, // 標題上的日期
  orders: { type: Array, required: true },
  demand: { type: Array, required: true }, // 只含還沒出貨的
  mode: { type: String, default: 'all' }, // 開啟時先勾選：all 全部｜slips 只有出貨單｜signs 只有簽收單｜amount 只有含金額的出貨單
})
const emit = defineEmits(['close'])
const { state, pickOf, placesOf, signOf, slipOf, canShowAmount, leadOf, run } = usePrint()
const withAmount = ref(false) // 出貨單附上金額與付款狀態

const pick = ref(true)
const chosen = ref(new Set()) // 出貨單：訂單 id（合併列印的用代表這組的那筆）
const signs = ref(new Set()) // 簽收單：地點 key
const skip = ref(new Set()) // 簽收單不納入的訂單 id（例如已經提前送的）
const places = computed(() => placesOf(props.orders))
// 列出順序與印出來的順序相同（依地點，社區在前、宅配在後）
// 合併列印的整組只列一次（一張出貨單）
const slipOrders = computed(() => places.value.flatMap((g) => g.orders.filter((o) => leadOf(o) === o.id)))
const groupIds = (o) => props.orders.filter((x) => leadOf(x) === o.id).map((x) => x.id)
const signPlaces = computed(() => places.value.filter((g) => !g.noSign)) // 寄給其他收件人的不用簽收單
const result = ref(null) // { ok, text }
watch(
  () => props.open,
  (v) => {
    // 列印到一半關掉再打開時，保留進度與勾選
    if (!v || state.busy) return
    // 預設只勾還沒出貨的；整天都出貨了就全勾（補印用）
    const any = props.orders.some(isOpen)
    pick.value = props.mode === 'all' && any
    withAmount.value = props.mode === 'amount'
    skip.value = new Set()
    chosen.value = new Set(props.mode === 'signs' ? [] : slipOrders.value.filter((o) => !any || isOpen(o)).map((o) => o.id))
    signs.value = new Set(['slips', 'amount'].includes(props.mode) ? [] : signPlaces.value.map((g) => g.key))
    result.value = null
  },
)
const all = computed(() => chosen.value.size === slipOrders.value.length)
const toggleAll = () => (chosen.value = new Set(all.value ? [] : slipOrders.value.map((o) => o.id)))
const allSigns = computed(() => signs.value.size === signPlaces.value.length)
const toggleAllSigns = () => (signs.value = new Set(allSigns.value ? [] : signPlaces.value.map((g) => g.key)))
function toggled(set, id) {
  const s = new Set(set)
  if (!s.delete(id)) s.add(id)
  return s
}

// 簽收單上的戶別：一筆訂單一個（合併列印的整組一個），點一下切換要不要納入
function homesOf(g) {
  const map = new Map()
  for (const o of g.orders) {
    const k = leadOf(o)
    if (!map.has(k)) map.set(k, { key: k, who: o.unit || o.customer_name || o.id, ids: [], shipped: true })
    const h = map.get(k)
    h.ids.push(o.id)
    if (isOpen(o)) h.shipped = false
  }
  const list = [...map.values()]
  // 同名的戶別（例如 7F 兩筆）加上訂單編號後 3 碼區分
  const dup = new Set(list.filter((h, i) => list.findIndex((x) => x.who === h.who) !== i).map((h) => h.who))
  for (const h of list) if (dup.has(h.who)) h.who += `·${h.key.slice(-3)}`
  return list
}
const included = (h) => !skip.value.has(h.ids[0])
function toggleHome(h) {
  const s = new Set(skip.value)
  for (const id of h.ids) if (included(h)) s.add(id)
  else s.delete(id)
  skip.value = s
}
const countedOf = (g) => g.counted.filter((o) => !skip.value.has(o.id))
// 簽收單上要代收的金額
const dueOf = (g) => {
  if (g.delivery) return ''
  const { sum } = collectOf(countedOf(g), leadOf)
  return sum ? `・代收 $${sum.toLocaleString('en-US')}` : ''
}
const name = (o) =>
  needsShip(o)
    ? `宅配 ${o.has_recipient ? o.recipient_name : o.buyer_name}`
    : [o.sub_community || o.community, o.unit, o.customer_name].filter(Boolean).join(' ')
const queue = computed(() => [
  ...(pick.value ? [{ pick: true, receipt: pickOf(props.date, props.orders.filter(isOpen), props.demand) }] : []),
  ...places.value.flatMap((g) => [
    ...(signs.value.has(g.key) ? [{ sign: g.key, receipt: signOf(g, skip.value) }] : []),
    ...g.orders.filter((o) => chosen.value.has(o.id)).map((o) => ({ id: o.id, receipt: slipOf(o, withAmount.value) })),
  ]),
])
const missing = computed(() => (props.open ? missingChars(queue.value.map((q) => q.receipt)) : []))

async function start() {
  const jobs = queue.value
  result.value = null
  const { printed, error } = await run(jobs.map((j) => j.receipt))
  // 印好的取消勾選，中斷後再按一次就只印剩下的
  const done = jobs.slice(0, printed)
  if (done.some((j) => j.pick)) pick.value = false
  signs.value = new Set([...signs.value].filter((k) => !done.some((j) => j.sign === k)))
  chosen.value = new Set([...chosen.value].filter((id) => !done.some((j) => j.id === id)))
  const left = jobs.length - printed
  if (!left) result.value = { ok: true, text: `已印完 ${printed} 張。` }
  else {
    const rest = `已印 ${printed} 張，還有 ${left} 張沒印，再按一次列印會接著印。`
    result.value = { ok: false, text: error ? `${error}。${printed ? rest : ''}` : `已停止。${rest}` }
  }
}
</script>

<template>
  <BottomSheet :open="open" :title="`列印 ${label} 單據`" @close="emit('close')">
    <fieldset class="lists" :disabled="state.busy">
      <label class="opt first">
        <input v-model="pick" type="checkbox" :disabled="!demand.length" />
        <span><strong>抓貨清單</strong><small class="num">{{ demand.length ? `${demand.length} 樣商品，共 1 張` : '已全部出貨，不用抓貨' }}</small></span>
      </label>
      <div class="head">
        <strong>簽收單 <small class="num">已選 {{ signs.size }} / {{ signPlaces.length }}</small></strong>
        <button type="button" class="all" @click="toggleAllSigns">{{ allSigns ? '全部取消' : '全選' }}</button>
      </div>
      <template v-for="g in signPlaces" :key="g.key">
        <label class="opt">
          <input type="checkbox" :checked="signs.has(g.key)" @change="signs = toggled(signs, g.key)" />
          <span>{{ g.place }}<small class="num">{{ g.delivery ? g.orders[0].id : `${countedOf(g).length} 筆` }}・{{ countedOf(g).reduce((n, o) => n + o.items.reduce((m, i) => m + i.qty, 0), 0) }} 件{{ dueOf(g) }}</small></span>
        </label>
        <div v-if="!g.delivery && signs.has(g.key)" class="homes" role="group" :aria-label="`${g.place} 納入的戶別`">
          <span class="homes-label">納入：</span>
          <button v-for="h in homesOf(g)" :key="h.key" type="button" class="home" :class="{ off: !included(h) }" :aria-pressed="included(h)" @click="toggleHome(h)">
            {{ h.who }}<small v-if="h.shipped">已出貨</small>
          </button>
        </div>
      </template>
      <div class="head">
        <strong>出貨單 <small class="num">已選 {{ chosen.size }} / {{ slipOrders.length }}</small></strong>
        <button type="button" class="all" @click="toggleAll">{{ all ? '全部取消' : '全選' }}</button>
      </div>
      <label class="opt amt">
        <input v-model="withAmount" type="checkbox" />
        <span><strong>附上金額與付款狀態</strong><small>給需要知道金額的客人；宅配服務寄給別人的不會印金額</small></span>
      </label>
      <label v-for="o in slipOrders" :key="o.id" class="opt">
        <input type="checkbox" :checked="chosen.has(o.id)" @change="chosen = toggled(chosen, o.id)" />
        <span>{{ name(o) }}<small class="num">{{ groupIds(o).join('＋') }}{{ groupIds(o).length > 1 ? '・合併列印' : '' }}{{ o.status === 'shipped' ? '・已出貨' : '' }}{{ withAmount && !canShowAmount(o) ? '・不印金額' : '' }}</small></span>
      </label>
    </fieldset>
    <p v-if="missing.length" class="warn">出單機印不出「{{ missing.join('、') }}」，會印成 □，請手寫補上。</p>
    <p v-if="result" class="result" :class="{ ok: result.ok }" role="status">{{ result.text }}</p>
    <template #footer>
      <button v-if="state.busy" type="button" class="btn ghost" :disabled="state.stop" @click="state.stop = true">{{ state.stop ? '停止中…' : '停止' }}</button>
      <button type="button" class="btn primary grow" :disabled="state.busy || !queue.length" @click="start">
        {{ state.busy ? `列印中 ${state.done} / ${state.total}` : `列印 ${queue.length} 張` }}
      </button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.lists {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.lists:disabled {
  opacity: 0.6;
}
.opt {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 48px;
  padding: 6px 2px;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}
.opt input {
  flex: none;
  width: 20px;
  height: 20px;
  accent-color: var(--primary);
}
.homes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 8px 0 10px 32px;
  border-bottom: 1px solid var(--line);
}
.homes-label {
  font-size: 0.82rem;
  color: var(--muted);
}
.home {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  font-weight: 700;
  font-size: 0.9rem;
}
.home small {
  font-size: 0.72rem;
  font-weight: 500;
  opacity: 0.85;
}
.home.off {
  background: var(--sand-1);
  color: var(--muted);
  text-decoration: line-through;
}
.opt.amt {
  margin-bottom: 4px;
  padding: 8px 12px;
  border: 0;
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.opt small {
  display: block;
  font-size: 0.82rem;
  color: var(--muted);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 14px;
}
.head small {
  margin-left: 4px;
  font-weight: 400;
  color: var(--muted);
}
.all {
  min-height: 40px;
  padding: 0 4px;
  color: var(--primary-ink);
  font-weight: 700;
  font-size: 0.9rem;
}
.warn {
  margin: 12px 0 0;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: #fbf0dc;
  color: #6f4a0d;
  font-size: 0.88rem;
}
.result {
  margin: 12px 0 0;
  font-size: 0.92rem;
  color: var(--danger);
}
.result.ok {
  color: #2f6b3a;
}
</style>
