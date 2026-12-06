<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { money } from '../utils/format'
import AppIcon from '../components/AppIcon.vue'
import { paymentLabel } from '../utils/payments'
import { loadLastOrder, saveLastOrder } from '../utils/lastOrder'
import { confirmLinePay, startLinePay } from '../services/api'

const route = useRoute()
const router = useRouter()
const order = ref(loadLastOrder())

// 付款狀態：done（一般完成）、confirming（向 LINE Pay 確認中）、paid、failed、cancelled
const state = ref('done')
const message = ref('')
const retrying = ref(false)

const oid = computed(() => (typeof route.query.oid === 'string' ? route.query.oid : order.value?.id))
const needsPay = computed(
  () => order.value?.payment_method === 'linepay' && order.value?.payment_status !== 'paid' && state.value !== 'confirming',
)

function markPaid() {
  if (order.value && order.value.id === oid.value) {
    order.value = { ...order.value, payment_status: 'paid' }
    saveLastOrder(order.value)
  }
}

onMounted(async () => {
  const q = route.query
  if (q.pay === 'linepay' && q.transactionId) {
    state.value = 'confirming'
    const r = await confirmLinePay(oid.value, q.transactionId)
    if (r.status === 'paid') {
      state.value = 'paid'
      markPaid()
    } else {
      state.value = 'failed'
      message.value = r.message || '付款未完成'
    }
    router.replace({ path: '/done' })
  } else if (q.pay === 'cancel') {
    state.value = 'cancelled'
    router.replace({ path: '/done' })
  } else if (q.pay === 'error') {
    state.value = 'failed'
    message.value = typeof q.msg === 'string' ? q.msg : '無法前往 LINE Pay'
    router.replace({ path: '/done' })
  }
})

// 稍後付款 / 重新付款
async function payNow() {
  retrying.value = true
  message.value = ''
  try {
    const r = await startLinePay(order.value.id)
    if (r.paid) {
      state.value = 'paid'
      markPaid()
    } else if (r.paymentUrl) {
      window.location.href = r.paymentUrl
      return
    }
  } catch (e) {
    state.value = 'failed'
    message.value = e.message
  }
  retrying.value = false
}

const heading = computed(
  () =>
    ({
      confirming: '確認付款中…',
      paid: '付款完成',
      failed: '訂單已成立，尚未付款',
      cancelled: '已取消付款，訂單已保留',
    })[state.value] || (needsPay.value ? '訂單已成立，尚未付款' : '訂單已送出'),
)
const lead = computed(() => {
  if (state.value === 'confirming') return '正在向 LINE Pay 確認，請不要關閉頁面'
  if (state.value === 'paid') return '謝謝你的訂購，我們會在出貨日送到社區。'
  if (needsPay.value) return '可以現在付款，也可以稍後回到這一頁再付款。'
  return '謝謝你的訂購，我們會在出貨日送到社區。'
})
</script>

<template>
  <div>
    <div class="scroll">
      <div class="badge" :class="{ wait: needsPay || state === 'confirming' }">
        <span v-if="state === 'confirming'" class="spinner" aria-hidden="true" />
        <AppIcon v-else :name="needsPay ? 'clock' : 'check'" :size="40" />
      </div>
      <h1 aria-live="polite">{{ heading }}</h1>
      <p class="lead">{{ lead }}</p>
      <p v-if="message" class="pay-msg" role="alert">{{ message }}</p>

      <section v-if="order" class="receipt" aria-label="訂單摘要">
        <dl>
          <div><dt>訂單編號</dt><dd class="num">{{ order.id }}</dd></div>
          <div><dt>社區 / 戶別</dt><dd>{{ order.community }} {{ order.unit }}</dd></div>
          <div v-if="order.customer_name"><dt>訂購人</dt><dd>{{ order.customer_name }}</dd></div>
          <div><dt>出貨日期</dt><dd class="num">{{ order.date_label || order.delivery_date }}</dd></div>
          <div><dt>付款方式</dt><dd>{{ paymentLabel(order) }}</dd></div>
          <div v-if="order.payment_method === 'linepay'">
            <dt>付款狀態</dt>
            <dd :class="order.payment_status === 'paid' ? 'paid' : 'unpaid'">{{ order.payment_status === 'paid' ? '已付款' : '未付款' }}</dd>
          </div>
        </dl>
        <ul class="items">
          <li v-for="i in order.items" :key="i.product_id">
            <span>{{ i.name }} × {{ i.qty }}</span>
            <span class="num">{{ money(i.price * i.qty) }}</span>
          </li>
        </ul>
        <p class="grand">
          <span>總計</span><strong class="num">{{ money(order.total) }}</strong>
        </p>
      </section>
    </div>

    <footer class="dock">
      <button v-if="needsPay" type="button" class="btn-primary linepay" :disabled="retrying" @click="payNow">
        <span v-if="retrying" class="spinner small" aria-hidden="true" />
        {{ retrying ? '前往 LINE Pay…' : '使用 LINE Pay 付款' }}
      </button>
      <button type="button" :class="needsPay ? 'btn-ghost' : 'btn-primary'" @click="router.replace('/')">繼續選購</button>
    </footer>
  </div>
</template>

<style scoped>
.scroll {
  flex: 1;
  overflow-y: auto;
  padding: 56px 22px 24px;
  text-align: center;
}
.badge {
  display: grid;
  place-items: center;
  width: 92px;
  height: 92px;
  margin: 0 auto 20px;
  border-radius: 50%;
  color: #fff;
  background: var(--grad-primary);
  box-shadow: var(--shadow-raised);
  animation: pop 520ms var(--ease-spring) both;
}
@keyframes pop {
  from {
    transform: scale(0.4);
    opacity: 0;
  }
}
h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 1.6rem;
  letter-spacing: 0.1em;
}
.lead {
  margin: 8px 0 28px;
  color: var(--muted);
}
.receipt {
  text-align: left;
  padding: 20px 20px 16px;
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
dl {
  margin: 0;
  display: grid;
  gap: 10px;
}
dl div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  font-weight: 500;
  text-align: right;
}
.items {
  list-style: none;
  margin: 16px 0 0;
  padding: 14px 0 0;
  border-top: 1px dashed var(--line);
  display: grid;
  gap: 6px;
}
.items li {
  display: flex;
  justify-content: space-between;
  color: var(--ink-soft);
}
.grand {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin: 14px 0 0;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  font-weight: 700;
}
.grand strong {
  font-family: var(--font-serif);
  font-size: 1.4rem;
  color: var(--primary-deep);
}
.dock {
  display: grid;
  gap: 10px;
  padding: 16px 22px calc(14px + var(--safe-bottom));
}
.badge.wait {
  color: var(--primary-ink);
  background: var(--sand-2);
  box-shadow: none;
}
.spinner {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 3px solid rgba(166, 95, 70, 0.25);
  border-top-color: var(--primary);
  animation: spin 800ms linear infinite;
}
.spinner.small {
  width: 18px;
  height: 18px;
  border: 2.5px solid rgba(255, 255, 255, 0.4);
  border-top-color: #fff;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
.pay-msg {
  margin: -16px 0 20px;
  color: var(--danger);
  font-size: 0.92rem;
}
dd.paid {
  color: var(--primary-ink);
}
dd.unpaid {
  color: var(--danger);
  font-weight: 700;
}
/* LINE Pay 品牌綠 */
.btn-primary.linepay {
  background: linear-gradient(180deg, #08c755, #06b04a);
  box-shadow: 0 8px 18px -8px rgba(6, 176, 74, 0.55);
}
.btn-ghost {
  min-height: 52px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--sand-3);
  color: var(--ink-soft);
  font-weight: 700;
  letter-spacing: 0.08em;
}
</style>
