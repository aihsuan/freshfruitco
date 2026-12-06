<script setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { useAdminStore, productTotals, sumQty, sumTotal, customerKey } from '../stores/admin'
import AppIcon from '../components/AppIcon.vue'
import BarList from './components/BarList.vue'
import OrderRow from './components/OrderRow.vue'

const store = useAdminStore()

const todays = computed(() =>
  store.scopedOrders
    .filter((o) => store.createdOn(o) === store.today)
    .sort((a, b) => b.created_at.localeCompare(a.created_at)),
)
const ranking = computed(() => productTotals(todays.value).map((r) => ({ label: r.name, value: r.qty })))
const pending = computed(() => todays.value.filter((o) => o.status === 'pending').length)
// 月結提醒：上個月以前的月結訂單還沒結清
const router = useRouter()
const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
const overdue = computed(() => {
  const list = store.scopedOrders.filter(
    (o) => o.payment_method === 'monthly' && o.payment_status !== 'paid' && new Date(o.created_at) < monthStart,
  )
  return { customers: new Set(list.map(customerKey)).size, amount: sumTotal(list) }
})
function goMonthly() {
  sessionStorage.setItem('ffc-admin-customers-tab', 'monthly')
  router.push('/admin/customers')
}
const dateLabel = new Date().toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' })
</script>

<template>
  <section>
    <div class="title-row">
      <h2 class="page-title serif">今日概況</h2>
      <p class="date num">{{ dateLabel }}</p>
    </div>

    <button v-if="overdue.customers" type="button" class="overdue" @click="goMonthly">
      <AppIcon name="clock" :size="18" />
      <span>
        <strong>月結提醒：{{ overdue.customers }} 位客戶上個月以前還沒結清</strong>
        <small class="num">共 ${{ overdue.amount.toLocaleString('zh-TW') }}・點這裡查看月結客戶</small>
      </span>
      <AppIcon name="chevron-right" :size="18" />
    </button>

    <div class="stats">
      <div class="panel stat">
        <p class="k">今日訂單 <AppIcon name="bag" :size="18" /></p>
        <p class="v">{{ todays.length }}<small>筆</small></p>
      </div>
      <div class="panel stat">
        <p class="k">今日訂單金額 <AppIcon name="wallet" :size="18" /></p>
        <p class="v">${{ sumTotal(todays).toLocaleString('zh-TW') }}</p>
      </div>
      <div class="panel stat">
        <p class="k">售出商品數 <AppIcon name="box" :size="18" /></p>
        <p class="v">{{ sumQty(todays) }}<small>件</small></p>
      </div>
      <div class="panel stat" :class="{ attention: pending > 0 }">
        <p class="k">待確認訂單 <AppIcon name="clock" :size="18" /></p>
        <p class="v">{{ pending }}<small>筆</small></p>
      </div>
    </div>

    <h2 class="section">今日商品銷售排行</h2>
    <div class="panel pad">
      <BarList v-if="ranking.length" :rows="ranking" />
      <p v-else class="empty">今天還沒有訂單</p>
    </div>

    <h2 class="section">最新訂單</h2>
    <ul v-if="todays.length" class="panel rows">
      <OrderRow v-for="o in todays" :key="o.id" :order="o" />
    </ul>
    <p v-else-if="!store.loading" class="panel empty">今天還沒有訂單</p>
  </section>
</template>

<style scoped>
.title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 12px 0 14px;
}
.overdue {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  margin-bottom: 14px;
  padding: 12px 14px;
  border-radius: var(--radius);
  background: #fde8e4;
  color: #8a2a1e;
  text-align: left;
}
.overdue > span {
  flex: 1;
  display: grid;
}
.overdue small {
  font-size: 0.82rem;
  opacity: 0.9;
}
.page-title {
  margin: 0;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.date {
  margin: 0;
  color: var(--muted);
  font-size: 0.9rem;
}
.pad {
  padding: 18px 16px;
}
.attention {
  border-color: var(--sand-3);
  background: #fbf1e9;
}
.attention .v {
  color: var(--primary-ink);
}
</style>
