<script setup>
// 列印當日單據：勾選抓貨清單與要印的出貨單，依序送到出單機
import { computed, ref, watch } from 'vue'
import { usePrint } from '../usePrint'
import { missingChars } from '../../lib/printer'
import BottomSheet from './BottomSheet.vue'

const props = defineProps({
  open: Boolean,
  date: { type: String, required: true }, // YYYY-MM-DD
  label: { type: String, required: true }, // 標題上的日期
  orders: { type: Array, required: true },
  demand: { type: Array, required: true },
  withPick: Boolean, // 開啟時是否先勾選抓貨清單
})
const emit = defineEmits(['close'])
const { state, pickOf, slipOf, run } = usePrint()

const pick = ref(true)
const chosen = ref(new Set())
const result = ref(null) // { ok, text }
watch(
  () => props.open,
  (v) => {
    // 列印到一半關掉再打開時，保留進度與勾選
    if (!v || state.busy) return
    const todo = props.orders.filter((o) => o.status !== 'shipped')
    pick.value = props.withPick
    chosen.value = new Set((todo.length ? todo : props.orders).map((o) => o.id))
    result.value = null
  },
)
const all = computed(() => chosen.value.size === props.orders.length)
const toggleAll = () => (chosen.value = new Set(all.value ? [] : props.orders.map((o) => o.id)))
function toggle(id) {
  const s = new Set(chosen.value)
  if (!s.delete(id)) s.add(id)
  chosen.value = s
}

const name = (o) =>
  o.buyer_name
    ? `宅配 ${o.has_recipient ? o.recipient_name : o.buyer_name}`
    : [o.sub_community || o.community, o.unit, o.customer_name].filter(Boolean).join(' ')
const queue = computed(() => [
  ...(pick.value ? [{ id: '', receipt: pickOf(props.date, props.orders, props.demand) }] : []),
  ...props.orders.filter((o) => chosen.value.has(o.id)).map((o) => ({ id: o.id, receipt: slipOf(o) })),
])
const missing = computed(() => (props.open ? missingChars(queue.value.map((q) => q.receipt)) : []))

async function start() {
  const jobs = queue.value
  result.value = null
  const { printed, error } = await run(jobs.map((j) => j.receipt))
  // 印好的取消勾選，中斷後再按一次就只印剩下的
  const s = new Set(chosen.value)
  for (const j of jobs.slice(0, printed)) j.id ? s.delete(j.id) : (pick.value = false)
  chosen.value = s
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
        <input v-model="pick" type="checkbox" />
        <span><strong>抓貨清單</strong><small class="num">{{ demand.length }} 樣商品，共 1 張</small></span>
      </label>
      <div class="head">
        <strong>出貨單 <small class="num">已選 {{ chosen.size }} / {{ orders.length }}</small></strong>
        <button type="button" class="all" @click="toggleAll">{{ all ? '全部取消' : '全選' }}</button>
      </div>
      <label v-for="o in orders" :key="o.id" class="opt">
        <input type="checkbox" :checked="chosen.has(o.id)" @change="toggle(o.id)" />
        <span>{{ name(o) }}<small class="num">{{ o.id }}{{ o.status === 'shipped' ? '・已出貨' : '' }}</small></span>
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
