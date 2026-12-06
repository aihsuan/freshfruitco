<script setup>
// 訂單列：點開看明細並變更狀態
import { computed, ref } from 'vue'
import { useAdminStore, STATUS } from '../../stores/admin'
import { paymentLabel, PAYMENT_STATUS } from '../../utils/payments'
import { updateOrderPayment } from '../../services/api'
import { useToast } from '../useToast'
import { money } from '../../utils/format'
import AppIcon from '../../components/AppIcon.vue'

const props = defineProps({
  order: { type: Object, required: true },
  meta: { type: String, default: 'time' }, // time：顯示下單時間；items：顯示商品摘要
})
const store = useAdminStore()
const { toast } = useToast()
const open = ref(false)
const busy = ref(false)

const time = (iso) => new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
const summary = (o) => o.items.map((i) => `${i.name} × ${i.qty}`).join('、')

// 付款狀態：舊資料沒有這個欄位時，現金視為已付
const payStatus = computed(() => props.order.payment_status || (props.order.payment_method === 'cash' ? 'paid' : 'unpaid'))
const payBusy = ref(false)
async function togglePaid() {
  const to = payStatus.value === 'paid' ? 'unpaid' : 'paid'
  if (to === 'unpaid' && !confirm('確定要把這筆訂單改回「未付款」嗎？')) return
  payBusy.value = true
  try {
    await updateOrderPayment(props.order.id, to)
    props.order.payment_status = to
    toast(`${props.order.customer_name || props.order.unit}：${PAYMENT_STATUS[to].label}`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    payBusy.value = false
  }
}

const next = {
  pending: { to: 'confirmed', label: '確認訂單' },
  confirmed: { to: 'shipped', label: '標記已出貨' },
  shipped: { to: 'confirmed', label: '改回未出貨' },
}

async function advance() {
  const n = next[props.order.status]
  busy.value = true
  try {
    await store.setStatus(props.order, n.to)
    toast(`${props.order.customer_name || props.order.unit} 的訂單：${STATUS[n.to].label}`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <li class="order" :class="{ open }">
    <button type="button" class="summary" :aria-expanded="open" @click="open = !open">
      <span class="who">
        <!-- 沒有留姓名時，以戶別當主要辨識 -->
        <strong>{{ order.customer_name || order.unit }}</strong>
        <small v-if="meta === 'time'" class="num">
          {{ time(order.created_at) }}{{ order.customer_name ? ` · ${order.unit}` : '' }}
          <span v-if="payStatus === 'unpaid'" class="unpaid"> · 未付款</span>
        </small>
        <small v-else>
          <span v-if="payStatus === 'unpaid'" class="unpaid">未付款 · </span>{{ order.customer_name ? `${order.unit} · ` : '' }}{{ summary(order) }}
        </small>
      </span>
      <span class="amount num">{{ money(order.total) }}</span>
      <span class="chip" :class="STATUS[order.status].tone">{{ STATUS[order.status].label }}</span>
      <AppIcon name="chevron-down" :size="18" class="caret" />
    </button>

    <div class="detail-wrap">
      <div class="detail" :inert="!open">
        <dl>
          <div><dt>訂單編號</dt><dd class="num">{{ order.id }}</dd></div>
          <div><dt>社區 / 戶別</dt><dd>{{ order.community }} {{ order.unit }}</dd></div>
          <div><dt>出貨日期</dt><dd class="num">{{ order.delivery_date }}</dd></div>
          <div><dt>付款方式</dt><dd>{{ paymentLabel(order) }}</dd></div>
          <div>
            <dt>付款狀態</dt>
            <dd>
              <span class="chip" :class="PAYMENT_STATUS[payStatus].tone">{{ PAYMENT_STATUS[payStatus].label }}</span>
              <button type="button" class="pay-toggle" :disabled="payBusy" @click="togglePaid">
                {{ payStatus === 'paid' ? '改回未付款' : '標記已付款' }}
              </button>
            </dd>
          </div>
        </dl>
        <ul class="items">
          <li v-for="i in order.items" :key="i.product_id">
            <span>{{ i.name }} × {{ i.qty }}</span>
            <span class="num">{{ money(i.price * i.qty) }}</span>
          </li>
        </ul>
        <button type="button" class="btn" :class="order.status === 'shipped' ? 'ghost' : 'primary'" :disabled="busy" @click="advance">
          {{ next[order.status].label }}
        </button>
      </div>
    </div>
  </li>
</template>

<style scoped>
.unpaid {
  color: var(--danger);
  font-weight: 700;
}
.pay-toggle {
  margin-left: 6px;
  min-height: 32px;
  padding: 0 8px;
  color: var(--primary-ink);
  font-size: 0.82rem;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.summary {
  display: grid;
  grid-template-columns: 1fr auto auto 18px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 64px;
  padding: 10px 14px;
  text-align: left;
}
.who {
  display: grid;
  min-width: 0;
}
.who strong {
  font-weight: 700;
}
.who small {
  color: var(--muted);
  font-size: 0.82rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.amount {
  font-weight: 700;
}
.caret {
  color: var(--muted);
  transition: transform 220ms var(--ease-out);
}
.open .caret {
  transform: rotate(180deg);
}

.detail-wrap {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 260ms var(--ease-out);
}
.open .detail-wrap {
  grid-template-rows: 1fr;
}
.detail {
  overflow: hidden;
  padding: 0 14px;
}
.open .detail {
  padding-bottom: 14px;
}
dl {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 0.9rem;
}
dl div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  text-align: right;
}
.items {
  list-style: none;
  margin: 10px 0 12px;
  padding: 0 12px;
  display: grid;
  gap: 4px;
  font-size: 0.92rem;
}
.items li {
  display: flex;
  justify-content: space-between;
}
.detail .btn {
  width: 100%;
}
</style>
