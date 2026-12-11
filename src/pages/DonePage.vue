<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { money } from '../utils/format'
import AppIcon from '../components/AppIcon.vue'
import { paymentLabel } from '../utils/payments'
import { fullAddress } from '../data/twDistricts'
import { needsShip, shipsToOther, slotLabel } from '../utils/shipping'
import { loadLastOrder, saveLastOrder, loadPendingPay, clearPendingPay } from '../utils/lastOrder'
import { confirmLinePay, cancelPendingPayment } from '../services/api'
import { useCartStore } from '../stores/cart'
import { useBase } from '../composables/useBase'

const weekday = ['日', '一', '二', '三', '四', '五', '六']
const dateLabel = (iso) => {
  if (!iso) return ''
  const d = new Date(iso + 'T00:00')
  return `${d.getMonth() + 1}/${d.getDate()}（${weekday[d.getDay()]}）`
}

const route = useRoute()
const router = useRouter()
const cart = useCartStore()
const base = useBase()
const order = ref(loadLastOrder())

// 狀態：done（完成）、confirming（向 LINE Pay 確認中）、failed（付款失敗）、cancelled（取消付款）
const state = ref('done')
const message = ref('')
const notPlaced = computed(() => state.value === 'failed' || state.value === 'cancelled')

onMounted(async () => {
  const q = route.query
  const pending = loadPendingPay()
  const oid = typeof q.oid === 'string' ? q.oid : pending?.id

  if (q.pay === 'linepay' && q.transactionId) {
    state.value = 'confirming'
    const r = await confirmLinePay(oid, q.transactionId)
    if (r.status === 'paid') {
      // 付款成功：訂單成立，清空購物車
      // 優先用伺服器回傳的明細（從 LINE App 導回、換了瀏覽器也看得到）
      const local = pending && pending.id === oid ? (({ payment_token, ...o }) => o)(pending) : null
      const fromServer = r.order
      order.value = fromServer
        ? { ...local, ...fromServer, date_label: local?.date_label || dateLabel(fromServer.delivery_date) }
        : local
          ? { ...local, payment_status: 'paid' }
          : null
      if (order.value) saveLastOrder(order.value)
      clearPendingPay()
      cart.clear()
      state.value = 'done'
    } else {
      if (pending?.id === oid) await cancelPendingPayment(oid, pending.payment_token)
      clearPendingPay()
      state.value = 'failed'
      message.value = r.message || '付款未完成，訂單未成立'
    }
    router.replace({ path: `${base.value}/done` })
  } else if (q.pay === 'cancel') {
    if (pending?.id === oid) await cancelPendingPayment(oid, pending.payment_token)
    clearPendingPay()
    state.value = 'cancelled'
    router.replace({ path: `${base.value}/done` })
  }
})

const heading = computed(
  () =>
    ({
      confirming: '確認付款中…',
      failed: '付款未完成，訂單未成立',
      cancelled: '已取消付款，訂單未成立',
    })[state.value] || '訂單已送出',
)
const lead = computed(() => {
  if (state.value === 'confirming') return '正在向 LINE Pay 確認，請不要關閉頁面'
  if (notPlaced.value) return '購物車的商品都還在，可以再試一次或改用其他付款方式。'
  return needsShip(order.value) ? '謝謝你的訂購，我們會在出貨日寄出。' : '謝謝你的訂購，我們會在出貨日送到社區。'
})
</script>

<template>
  <div>
    <div class="scroll">
      <div class="badge" :class="{ wait: notPlaced || state === 'confirming' }">
        <span v-if="state === 'confirming'" class="spinner" aria-hidden="true" />
        <AppIcon v-else :name="notPlaced ? 'x' : 'check'" :size="40" />
      </div>
      <h1 aria-live="polite">{{ heading }}</h1>
      <p class="lead">{{ lead }}</p>
      <p v-if="message" class="pay-msg" role="alert">{{ message }}</p>

      <section v-if="order && state === 'done'" class="receipt" aria-label="訂單摘要">
        <dl>
          <div><dt>訂單編號</dt><dd class="num">{{ order.id }}</dd></div>
          <template v-if="order.buyer_name">
            <div><dt>訂購人</dt><dd>{{ order.buyer_name }}　<span class="num">{{ order.buyer_phone }}</span></dd></div>
            <div v-if="!order.has_recipient"><dt>寄送地址</dt><dd>{{ fullAddress(order.buyer_city, order.buyer_district, order.buyer_address) }}</dd></div>
            <template v-else>
              <div><dt>收件人</dt><dd>{{ order.recipient_name }}　<span class="num">{{ order.recipient_phone }}</span></dd></div>
              <div><dt>寄送地址</dt><dd>{{ fullAddress(order.recipient_city, order.recipient_district, order.recipient_address) }}</dd></div>
            </template>
          </template>
          <template v-else-if="!order.unit && order.customer_name">
            <div><dt>訂購人</dt><dd>{{ order.customer_name }}</dd></div>
            <div v-if="order.deliver_by"><dt>送達時間</dt><dd class="num">{{ order.deliver_by }} 前</dd></div>
          </template>
          <template v-else>
            <div><dt>社區 / 戶別</dt><dd>{{ order.sub_community || order.community }} {{ order.unit }}</dd></div>
            <div v-if="order.customer_name"><dt>訂購人</dt><dd>{{ order.customer_name }}</dd></div>
          </template>
          <div><dt>出貨日期</dt><dd class="num">{{ order.date_label || order.delivery_date }}</dd></div>
          <div><dt>付款方式</dt><dd>{{ paymentLabel(order) }}</dd></div>
          <div>
            <dt>付款狀態</dt>
            <dd v-if="order.payment_status === 'paid'" class="paid">已付款</dd>
            <dd v-else class="unpaid">待付款</dd>
          </div>
        </dl>
        <section v-if="shipsToOther(order)" class="waybill" aria-label="宅配單">
          <h4>宅配單</h4>
          <dl>
            <div v-if="order.sender_name"><dt>寄件人</dt><dd>{{ order.sender_name }}　<span class="num">{{ order.sender_phone }}</span></dd></div>
            <div><dt>收件人</dt><dd>{{ order.recipient_name }}　<span class="num">{{ order.recipient_phone }}</span></dd></div>
            <div><dt>寄送地址</dt><dd>{{ fullAddress(order.recipient_city, order.recipient_district, order.recipient_address) }}</dd></div>
            <div v-if="order.ship_slot"><dt>希望時段</dt><dd>{{ slotLabel(order.ship_slot) }}</dd></div>
          </dl>
        </section>
        <ul class="items">
          <li v-for="i in order.items" :key="i.product_id">
            <span>{{ i.name }} × {{ i.qty }}</span>
            <span class="num">{{ money(i.price * i.qty) }}</span>
          </li>
        </ul>
        <p v-if="order.shipping_fee != null && needsShip(order)" class="fee-line num">
          <span>運費</span><span>{{ order.shipping_fee ? money(order.shipping_fee) : '免運' }}</span>
        </p>
        <p v-if="order.note" class="note-line"><span>備註</span><span>{{ order.note }}</span></p>
        <p class="grand">
          <span>總計</span><strong class="num">{{ money(order.total) }}</strong>
        </p>
      </section>
    </div>

    <footer class="dock">
      <template v-if="notPlaced">
        <button type="button" class="btn-primary" @click="router.replace(`${base}/checkout`)">回到結帳重新付款</button>
        <button type="button" class="btn-ghost" @click="router.replace(`${base}/cart`)">查看購物車</button>
      </template>
      <button v-else-if="state === 'done'" type="button" class="btn-primary" @click="router.replace(base || '/')">繼續選購</button>
    </footer>
  </div>
</template>

<style scoped>
.scroll {
  flex: 1 0 auto;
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
.waybill {
  margin-top: 16px;
  padding: 12px;
  border: 1.5px dashed #d9c5a9;
  border-radius: var(--radius-sm);
}
.waybill h4 {
  margin: 0 0 8px;
  color: var(--primary-ink);
  font-size: 0.95rem;
  letter-spacing: 0.08em;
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
.fee-line,
.note-line {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin: 8px 0 0;
  color: var(--ink-soft);
  font-size: 0.92rem;
}
.note-line span:last-child {
  text-align: right;
  white-space: pre-wrap;
}
.dock {
  position: sticky;
  bottom: 0;
  z-index: 8;
  background: rgba(247, 241, 231, 0.92);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid var(--line);
  display: grid;
  gap: 10px;
  padding: 12px 22px calc(10px + var(--safe-bottom));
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
