<script setup>
import { useRouter } from 'vue-router'
import { money } from '../utils/format'
import AppIcon from '../components/AppIcon.vue'
import { paymentLabel } from '../utils/payments'

const router = useRouter()
const order = JSON.parse(sessionStorage.getItem('ffc-last-order') || 'null')
</script>

<template>
  <div>
    <div class="scroll">
      <div class="badge"><AppIcon name="check" :size="40" /></div>
      <h1>訂單已送出</h1>
      <p class="lead">謝謝你的訂購，我們會在出貨日送到社區。</p>

      <section v-if="order" class="receipt" aria-label="訂單摘要">
        <dl>
          <div><dt>訂單編號</dt><dd class="num">{{ order.id }}</dd></div>
          <div><dt>社區 / 戶別</dt><dd>{{ order.community }} {{ order.unit }}</dd></div>
          <div v-if="order.customer_name"><dt>訂購人</dt><dd>{{ order.customer_name }}</dd></div>
          <div><dt>出貨日期</dt><dd class="num">{{ order.date_label || order.delivery_date }}</dd></div>
          <div><dt>付款方式</dt><dd>{{ paymentLabel(order) }}</dd></div>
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
      <button type="button" class="btn-primary" @click="router.replace('/')">繼續選購</button>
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
  padding: 16px 22px calc(14px + var(--safe-bottom));
}
</style>
