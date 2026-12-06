<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { useCommunity } from '../composables/useCommunity'
import { useSiteStore } from '../stores/site'
import { useBase } from '../composables/useBase'
import { normalizePayments, PAYMENT_DEFAULTS } from '../utils/payments'
import { FEATURES } from '../config/features'
import { submitOrder, startLinePay, cancelPendingPayment } from '../services/api'
import { saveLastOrder, savePendingPay } from '../utils/lastOrder'
import { money } from '../utils/format'
import PageHeader from '../components/PageHeader.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const router = useRouter()
const community = useCommunity()
const site = useSiteStore()
const base = useBase()
site.load(String(router.currentRoute.value.params.slug))

const PROFILE_KEY = 'ffc-profile-v1'
const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}')

const form = reactive({
  name: saved.name || '',
  unit: saved.unit || '',
  date: '',
  payment: saved.payment || '',
})
const errors = reactive({})
const submitting = ref(false)
const paying = ref(false)
const submitError = ref('')

// 出貨日期與付款方式：讀取後台「團購設定」
const weekday = ['日', '一', '二', '三', '四', '五', '六']
const dates = computed(() =>
  site.deliveryDates.map((iso) => {
    const d = new Date(iso + 'T00:00')
    return { value: iso, label: `${d.getMonth() + 1}/${d.getDate()}（${weekday[d.getDay()]}）` }
  }),
)

const payments = computed(() => {
  const pm = normalizePayments(site.settings?.payment_methods)
  return PAYMENT_DEFAULTS.filter((d) => pm[d.id].enabled).map((d) => ({ value: d.id, label: pm[d.id].label }))
})
// 已記住的付款方式若被後台關閉就清掉
watch(payments, (list) => {
  if (form.payment && !list.some((p) => p.value === form.payment)) form.payment = ''
}, { immediate: true })
const fields = {
  ...(FEATURES.collectName ? { name: '請輸入訂購人姓名' } : {}),
  unit: '請輸入戶別',
  date: '請選擇出貨日期',
  payment: '請選擇付款方式',
}

function validate(key) {
  const v = String(form[key]).trim()
  if (!v) errors[key] = fields[key]
  else delete errors[key]
}

// 已經標錯的欄位，一修正就立刻清掉錯誤
Object.keys(fields).forEach((key) =>
  watch(
    () => form[key],
    () => errors[key] && validate(key),
  ),
)

async function submit() {
  if (site.orderState !== 'open') {
    submitError.value = '本期團購目前未開放下單'
    return
  }
  Object.keys(fields).forEach(validate)
  const firstBad = Object.keys(fields).find((k) => errors[k])
  if (firstBad) {
    await nextTick()
    document.getElementById(`f-${firstBad}`)?.focus()
    return
  }

  submitting.value = true
  submitError.value = ''
  try {
    const order = {
      community_slug: site.community?.slug || String(router.currentRoute.value.params.slug),
      community: community.value,
      customer_name: FEATURES.collectName ? form.name.trim() : '',
      unit: form.unit.trim(),
      delivery_date: form.date,
      payment_method: form.payment,
      payment_label: payments.value.find((p) => p.value === form.payment)?.label,
      items: cart.lines.map((l) => ({
        product_id: l.product.id,
        name: l.product.name,
        price: l.product.price,
        qty: l.qty,
      })),
      total: cart.total,
    }
    const res = await submitOrder(order)
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ name: FEATURES.collectName ? order.customer_name : '', unit: order.unit, payment: order.payment_method }))
    const dateLabel = dates.value.find((d) => d.value === order.delivery_date)?.label
    const saved = {
      ...order,
      id: res.id,
      total: res.total ?? order.total,
      payment_label: res.payment_label || order.payment_label,
      payment_status: res.payment_status || 'unpaid',
      date_label: dateLabel,
    }
    // LINE Pay：付款成功才成立訂單。購物車先保留，付款失敗或取消可以直接再試
    if (order.payment_method === 'linepay') {
      savePendingPay({ ...saved, payment_token: res.payment_token })
      paying.value = true
      try {
        const pay = await startLinePay(res.id, window.location.origin + base.value)
        if (pay.paymentUrl) {
          window.location.href = pay.paymentUrl
          return
        }
        throw new Error('無法連線到 LINE Pay，請稍後再試')
      } catch (e) {
        await cancelPendingPayment(res.id, res.payment_token)
        paying.value = false
        submitError.value = `${e.message || '無法連線到 LINE Pay'}，訂單未成立。可以稍後再試，或改用其他付款方式。`
        return
      }
    }

    saveLastOrder(saved)
    cart.clear()
    router.replace(`${base.value}/done`)
  } catch (e) {
    // 資料庫回傳的中文原因（例如商品已下架、未開放下單）直接顯示；其他錯誤顯示通用訊息
    submitError.value = /[\u4e00-\u9fff]/.test(e?.message || '') ? e.message : '訂單送出失敗，請檢查網路後再試一次'
  } finally {
    if (!paying.value) submitting.value = false
  }
}
</script>

<template>
  <div>
    <PageHeader title="訂購資訊" :back="`${base}/cart`" />

    <form class="scroll" novalidate @submit.prevent="submit">
      <div class="field">
        <label for="f-community" class="label">
          社區名稱 <span class="tag">自動帶入</span>
        </label>
        <input id="f-community" class="input readonly" :value="community" readonly />
        <p class="error" aria-hidden="true" />
      </div>

      <div v-if="FEATURES.collectName" class="field">
        <label for="f-name" class="label">訂購人</label>
        <input
          id="f-name"
          v-model="form.name"
          class="input"
          :class="{ invalid: errors.name }"
          placeholder="請輸入姓名"
          autocomplete="name"
          :aria-invalid="!!errors.name"
          aria-describedby="e-name"
          @blur="errors.name && validate('name')"
        />
        <p id="e-name" class="error" role="alert">{{ errors.name }}</p>
      </div>

      <div class="field">
        <label for="f-unit" class="label">戶別</label>
        <input
          id="f-unit"
          v-model="form.unit"
          class="input"
          :class="{ invalid: errors.unit }"
          placeholder="例 A棟 8F-2"
          :aria-invalid="!!errors.unit"
          aria-describedby="e-unit"
          @blur="errors.unit && validate('unit')"
        />
        <p id="e-unit" class="error" role="alert">{{ errors.unit }}</p>
      </div>

      <div class="field">
        <label for="f-date" class="label">出貨日期</label>
        <div class="select-wrap">
          <select
            id="f-date"
            v-model="form.date"
            class="input"
            :class="{ invalid: errors.date, placeholder: !form.date }"
            :aria-invalid="!!errors.date"
            aria-describedby="e-date"
            @change="validate('date')"
          >
            <option value="" disabled>請選擇日期</option>
            <option v-for="d in dates" :key="d.value" :value="d.value">{{ d.label }}</option>
          </select>
          <AppIcon name="chevron-down" class="select-icon" />
        </div>
        <p id="e-date" class="error" role="alert">{{ errors.date }}</p>
      </div>

      <fieldset class="field" aria-describedby="e-payment">
        <legend class="label">付款方式</legend>
        <div class="options">
          <label v-for="p in payments" :key="p.value" class="option" :class="{ on: form.payment === p.value }">
            <input
              :id="p.value === payments[0]?.value ? 'f-payment' : undefined"
              v-model="form.payment"
              type="radio"
              name="payment"
              :value="p.value"
              class="sr-only"
              @change="validate('payment')"
            />
            <span class="radio" aria-hidden="true" />
            {{ p.label }}
          </label>
        </div>
        <p id="e-payment" class="error" role="alert">{{ errors.payment }}</p>
      </fieldset>

      <button type="submit" class="sr-only" tabindex="-1">送出</button>
    </form>

    <footer class="dock">
      <div class="sum">
        <span class="count num">{{ cart.count }} 件商品</span>
        <span class="total">
          <span class="total-label">訂單總計</span>
          <strong class="num">{{ money(cart.total) }}</strong>
        </span>
      </div>
      <p v-if="submitError" class="submit-error" role="alert">{{ submitError }}</p>
      <button type="button" class="btn-primary" :disabled="submitting" @click="submit">
        <template v-if="paying"><span class="spinner" aria-hidden="true" /> 前往 LINE Pay…</template>
        <template v-else-if="submitting"><span class="spinner" aria-hidden="true" /> 送出中…</template>
        <template v-else>送出訂單 <AppIcon name="arrow-right" /></template>
      </button>
    </footer>
  </div>
</template>

<style scoped>
.scroll {
  flex: 1;
  overflow-y: auto;
  margin: 0;
  padding: 12px 22px 24px;
}
.field {
  margin: 0 0 6px;
  padding: 0;
  border: 0;
  min-width: 0;
}
.label {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0;
  margin-bottom: 10px;
  font-size: 1.08rem;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.tag {
  padding: 3px 12px;
  border-radius: var(--radius-pill);
  background: var(--surface-sunk);
  color: var(--muted);
  font-size: 0.8rem;
  font-weight: 500;
}

.input {
  width: 100%;
  min-height: 56px;
  padding: 0 18px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-size: 1.05rem;
  box-shadow:
    inset 0 1px 2px rgba(90, 60, 35, 0.05),
    0 1px 0 rgba(255, 255, 255, 0.8);
  transition:
    border-color 180ms,
    box-shadow 180ms;
  appearance: none;
}
.input::placeholder,
.input.placeholder {
  color: #8f8a80;
}
.input:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow:
    0 0 0 4px rgba(166, 95, 70, 0.16),
    inset 0 1px 2px rgba(90, 60, 35, 0.05);
}
.input.readonly {
  background: var(--surface-sunk);
  color: var(--muted);
  box-shadow: var(--shadow-inset);
}
.input.invalid {
  border-color: var(--danger);
}

.select-wrap {
  position: relative;
}
.select-wrap .input {
  padding-right: 48px;
  cursor: pointer;
}
.select-icon {
  position: absolute;
  right: 16px;
  top: 50%;
  translate: 0 -50%;
  pointer-events: none;
  color: var(--ink-soft);
}

.options {
  display: grid;
  gap: 12px;
}
.option {
  display: flex;
  align-items: center;
  gap: 16px;
  min-height: 60px;
  padding: 0 20px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-size: 1.05rem;
  cursor: pointer;
  box-shadow:
    0 1px 2px rgba(90, 60, 35, 0.05),
    inset 0 1px 0 #fff;
  transition:
    border-color 180ms,
    box-shadow 220ms var(--ease-out),
    transform 120ms;
}
.option:active {
  transform: scale(0.99);
}
.option.on {
  border-color: var(--primary);
  background: rgba(228, 213, 192, 0.35);
  box-shadow:
    0 0 0 1px var(--primary),
    0 6px 16px -8px rgba(120, 60, 35, 0.35);
}
.option:has(input:focus-visible) {
  outline: 3px solid color-mix(in srgb, var(--primary) 55%, transparent);
  outline-offset: 2px;
}
.radio {
  flex: none;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2px solid var(--primary);
  display: grid;
  place-items: center;
}
.radio::after {
  content: '';
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--primary);
  transform: scale(0);
  transition: transform 220ms var(--ease-spring);
}
.option.on .radio::after {
  transform: scale(1);
}

.error {
  min-height: 1.4em;
  margin: 6px 2px 8px;
  font-size: 0.88rem;
  color: var(--danger);
}

.dock {
  padding: 16px 22px calc(14px + var(--safe-bottom));
  border-top: 1px solid var(--line);
  background: var(--bg);
}
.sum {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 14px;
}
.count {
  font-weight: 700;
  font-size: 1.05rem;
}
.total {
  display: inline-flex;
  align-items: baseline;
  gap: 12px;
}
.total-label {
  color: var(--ink-soft);
  font-size: 0.95rem;
}
.total strong {
  font-family: var(--font-serif);
  font-size: 1.7rem;
  color: var(--primary-deep);
}
.submit-error {
  margin: -4px 0 12px;
  color: var(--danger);
  font-size: 0.92rem;
  text-align: center;
}
.spinner {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2.5px solid rgba(255, 255, 255, 0.4);
  border-top-color: #fff;
  animation: spin 700ms linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
