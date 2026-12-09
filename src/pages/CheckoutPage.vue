<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { useCommunity } from '../composables/useCommunity'
import { useSiteStore } from '../stores/site'
import { useBase } from '../composables/useBase'
import { normalizePayments, PAYMENT_DEFAULTS } from '../utils/payments'
import { FEATURES } from '../config/features'
import { submitOrder, startLinePay, cancelPendingPayment } from '../services/api'
import { saveLastOrder, savePendingPay } from '../utils/lastOrder'
import { notePurchased } from '../utils/taste'
import { mountTurnstile, turnstileEnabled } from '../utils/turnstile'
import { logError } from '../utils/errorLog'
import { shippingFee, validPhone, openDateRange, freeZoneText } from '../utils/shipping'
import { TW_CITIES, TW_DISTRICTS, zipOf } from '../data/twDistricts'
import { money } from '../utils/format'
import PageHeader from '../components/PageHeader.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const router = useRouter()
const community = useCommunity()
const site = useSiteStore()
const base = useBase()
site.load(String(router.currentRoute.value.params.slug))

// 訂購資訊格式：unit 社區取貨（戶別）／office 辦公室（訂購人＋幾點前送達）／delivery 宅配（訂購人姓名電話地址）
const isDelivery = computed(() => site.community?.order_form === 'delivery')
const isOffice = computed(() => site.community?.order_form === 'office')
const isOpenDate = computed(() => site.community?.date_mode === 'open')

// 辦公室：希望幾點前送達（24 小時制，08:00～20:00 每半小時）
const DELIVER_TIMES = Array.from({ length: 25 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

const PROFILE_KEY = 'ffc-profile-v1'
const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}')

const form = reactive({
  name: saved.name || '',
  unit: saved.unit || '',
  sub_community: saved.sub_community || '',
  office_name: saved.office_name || '',
  deliver_by: '',
  date: '',
  payment: saved.payment || '',
  note: '',
  buyer_name: saved.buyer_name || '',
  buyer_phone: saved.buyer_phone || '',
  buyer_city: saved.buyer_city || '',
  buyer_district: saved.buyer_district || '',
  buyer_address: saved.buyer_address || '',
  has_recipient: false,
  recipient_name: '',
  recipient_phone: '',
  recipient_city: '',
  recipient_district: '',
  recipient_address: '',
})
// 子社區：多個社區共用時才顯示「社區名稱」選單（只列後台設定的名稱）
const subs = computed(() => (!isDelivery.value && !isOffice.value ? site.community?.sub_communities || [] : []))
watch(
  subs,
  (list) => {
    if (form.sub_community && !list.includes(form.sub_community)) form.sub_community = ''
    if (!form.sub_community && list.length === 1) form.sub_community = list[0]
  },
  { immediate: true },
)
const errors = reactive({})

// 真人驗證（Cloudflare Turnstile）：大多數人看不到，只有需要時才出現勾選框
const tsEl = ref(null)
let ts = null
let tsLoad = null
onMounted(() => {
  if (!turnstileEnabled() || !tsEl.value) return
  tsLoad = mountTurnstile(tsEl.value)
    .then((w) => (ts = w))
    .catch((e) => logError(e.message))
})
onBeforeUnmount(() => ts?.remove())
const submitting = ref(false)
const paying = ref(false)
const submitError = ref('')

// 地址區塊（訂購人／收件人）
const addrBlocks = computed(() => [
  { key: 'buyer', label: '訂購人地址', show: true },
  { key: 'recipient', label: '收件人地址', show: form.has_recipient },
])
const districtsOf = (key) => TW_DISTRICTS[form[`${key}_city`]] || []
for (const key of ['buyer', 'recipient'])
  watch(
    () => form[`${key}_city`],
    () => {
      if (form[`${key}_district`] && !districtsOf(key).includes(form[`${key}_district`])) form[`${key}_district`] = ''
    },
  )

// 出貨日期：限定日期（後台設定）或不限日期（明天起到 N 天內自選）
const weekday = ['日', '一', '二', '三', '四', '五', '六']
const fmt = (iso) => {
  const d = new Date(iso + 'T00:00')
  return `${d.getMonth() + 1}/${d.getDate()}（${weekday[d.getDay()]}）`
}
const dates = computed(() => site.deliveryDates.map((iso) => ({ value: iso, label: fmt(iso) })))
// 限定日期只有一個可選時自動帶入；選過的日期已不在清單裡就清掉
watch(
  [dates, isOpenDate],
  ([list, open]) => {
    if (open) return
    if (form.date && !list.some((d) => d.value === form.date)) form.date = ''
    if (!form.date && list.length === 1) form.date = list[0].value
  },
  { immediate: true },
)
const openRange = computed(() => openDateRange(site.community))

const payments = computed(() => {
  const pm = normalizePayments(site.settings?.payment_methods)
  return PAYMENT_DEFAULTS.filter((d) => pm[d.id].enabled).map((d) => ({
    value: d.id,
    label: pm[d.id].label,
    note: d.id === 'monthly' ? '每月統一結帳' : '',
  }))
})
// 已記住的付款方式若被後台關閉就清掉
watch(
  payments,
  (list) => {
    if (form.payment && !list.some((p) => p.value === form.payment)) form.payment = ''
  },
  { immediate: true },
)

// 運費：依收件地址（有填不同收件人就用收件人的）
const shipCity = computed(() => (form.has_recipient ? form.recipient_city : form.buyer_city))
const shipDistrict = computed(() => (form.has_recipient ? form.recipient_district : form.buyer_district))
const fee = computed(() => (isDelivery.value ? shippingFee(site.community, shipCity.value, shipDistrict.value) : 0))
const grand = computed(() => cart.total + (fee.value || 0))
const freeText = computed(() => freeZoneText(site.community?.free_zones))

// 檢查規則：回傳錯誤訊息或空字串
const filled = (v) => String(v ?? '').trim() !== ''
const rules = computed(() => {
  const r = {}
  if (isDelivery.value) {
    r.buyer_name = () => (filled(form.buyer_name) ? '' : '請輸入訂購人姓名')
    r.buyer_phone = () => (validPhone(form.buyer_phone) ? '' : '請輸入正確的電話（手機或市話）')
    r.buyer_address = () =>
      form.buyer_city && form.buyer_district && filled(form.buyer_address) ? '' : '請選擇縣市、區並填寫詳細地址'
    if (form.has_recipient) {
      r.recipient_name = () => (filled(form.recipient_name) ? '' : '請輸入收件人姓名')
      r.recipient_phone = () => (validPhone(form.recipient_phone) ? '' : '請輸入正確的電話（手機或市話）')
      r.recipient_address = () =>
        form.recipient_city && form.recipient_district && filled(form.recipient_address) ? '' : '請選擇縣市、區並填寫詳細地址'
    }
  } else if (isOffice.value) {
    r.office_name = () => (filled(form.office_name) ? '' : '請輸入訂購人')
  } else {
    if (subs.value.length) r.sub_community = () => (form.sub_community ? '' : '請選擇社區名稱')
    if (FEATURES.collectName) r.name = () => (filled(form.name) ? '' : '請輸入訂購人姓名')
    r.unit = () => (filled(form.unit) ? '' : '請輸入戶別')
  }
  r.date = () => {
    if (!form.date) return '請選擇出貨日期'
    if (isOpenDate.value && (form.date < openRange.value.min || form.date > openRange.value.max))
      return `請選擇 ${fmt(openRange.value.min)}～${fmt(openRange.value.max)} 之間的日期`
    return ''
  }
  r.payment = () => (form.payment ? '' : '請選擇付款方式')
  return r
})

function validate(key) {
  const msg = rules.value[key]?.()
  if (msg) errors[key] = msg
  else delete errors[key]
}

// 已經標錯的欄位，一修正就立刻重新檢查
watch(
  () => ({ ...form }),
  () => Object.keys(errors).forEach((k) => (rules.value[k] ? validate(k) : delete errors[k])),
  { deep: true },
)

// 錯誤時要聚焦的欄位
const focusId = (key) =>
  ({
    buyer_address: form.buyer_city ? (form.buyer_district ? 'f-buyer-address' : 'f-buyer-district') : 'f-buyer-city',
    recipient_address: form.recipient_city ? (form.recipient_district ? 'f-recipient-address' : 'f-recipient-district') : 'f-recipient-city',
    office_name: 'f-office-name',
    sub_community: 'f-sub-community',
  })[key] || `f-${key.replace('_', '-')}`

async function submit() {
  if (site.orderState !== 'open') {
    submitError.value = site.orderState === 'paused' ? '本期團購尚未開放' : '本期團購目前未開放下單'
    return
  }
  Object.keys(errors).forEach((k) => delete errors[k])
  Object.keys(rules.value).forEach(validate)
  const firstBad = Object.keys(rules.value).find((k) => errors[k])
  if (firstBad) {
    await nextTick()
    document.getElementById(focusId(firstBad))?.focus()
    return
  }

  submitting.value = true
  submitError.value = ''
  try {
    const delivery = isDelivery.value
    const office = isOffice.value
    const slug = site.community?.slug || String(router.currentRoute.value.params.slug)
    const order = {
      community_slug: slug,
      community: community.value,
      customer_name: delivery ? form.buyer_name.trim() : office ? form.office_name.trim() : FEATURES.collectName ? form.name.trim() : '',
      unit: delivery || office ? '' : form.unit.trim(),
      sub_community: !delivery && !office && subs.value.length ? form.sub_community : '',
      deliver_by: office ? form.deliver_by : '',
      delivery_date: form.date,
      payment_method: form.payment,
      payment_label: payments.value.find((p) => p.value === form.payment)?.label,
      note: form.note.trim(),
      ...(delivery
        ? {
            buyer_name: form.buyer_name.trim(),
            buyer_phone: form.buyer_phone.trim(),
            buyer_city: form.buyer_city,
            buyer_district: form.buyer_district,
            buyer_address: form.buyer_address.trim(),
            has_recipient: form.has_recipient,
            ...(form.has_recipient
              ? {
                  recipient_name: form.recipient_name.trim(),
                  recipient_phone: form.recipient_phone.trim(),
                  recipient_city: form.recipient_city,
                  recipient_district: form.recipient_district,
                  recipient_address: form.recipient_address.trim(),
                }
              : {}),
          }
        : {}),
      items: cart.lines.map((l) => ({
        product_id: l.product.id,
        name: l.product.name,
        price: l.product.price,
        qty: l.qty,
      })),
      total: grand.value,
    }
    let token = ''
    if (turnstileEnabled()) {
      await tsLoad
      if (!ts) throw new Error('真人驗證載入失敗，請檢查網路後重新整理')
      token = await ts.getToken()
    }
    const res = await submitOrder(order, token).finally(() => ts?.reset())
    notePurchased(slug, order.items.map((i) => i.product_id))
    // 記住這支手機的資料，下次自動帶入（不含收件人與備註）
    localStorage.setItem(
      PROFILE_KEY,
      JSON.stringify({
        name: FEATURES.collectName ? form.name.trim() : '',
        unit: delivery || office ? saved.unit || '' : order.unit,
        sub_community: order.sub_community || saved.sub_community || '',
        office_name: office ? order.customer_name : saved.office_name || '',
        payment: order.payment_method,
        ...(delivery
          ? {
              buyer_name: order.buyer_name,
              buyer_phone: order.buyer_phone,
              buyer_city: order.buyer_city,
              buyer_district: order.buyer_district,
              buyer_address: order.buyer_address,
            }
          : {
              buyer_name: saved.buyer_name,
              buyer_phone: saved.buyer_phone,
              buyer_city: saved.buyer_city,
              buyer_district: saved.buyer_district,
              buyer_address: saved.buyer_address,
            }),
      }),
    )
    const savedOrder = {
      ...order,
      id: res.id,
      subtotal: res.subtotal ?? cart.total,
      shipping_fee: res.shipping_fee ?? (fee.value || 0),
      total: res.total ?? order.total,
      payment_label: res.payment_label || order.payment_label,
      payment_status: res.payment_status || 'unpaid',
      date_label: fmt(order.delivery_date),
    }
    // LINE Pay：付款成功才成立訂單。購物車先保留，付款失敗或取消可以直接再試
    if (order.payment_method === 'linepay') {
      savePendingPay({ ...savedOrder, payment_token: res.payment_token })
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

    saveLastOrder(savedOrder)
    cart.clear()
    router.replace(`${base.value}/done`)
  } catch (e) {
    // 資料庫回傳的中文原因（例如商品已下架、未開放下單）直接顯示；其他錯誤顯示通用訊息
    submitError.value = /[一-鿿]/.test(e?.message || '') ? e.message : '訂單送出失敗，請檢查網路後再試一次'
    logError(`下單失敗：${e?.message || e}`, 'order')
  } finally {
    if (!paying.value) submitting.value = false
  }
}
</script>

<template>
  <div>
    <PageHeader title="訂購資訊" :back="`${base}/cart`" />

    <form class="scroll" novalidate @submit.prevent="submit">
      <!-- 格式：辦公室 -->
      <template v-if="isOffice">
        <div class="field">
          <label for="f-office-name" class="label">訂購人</label>
          <input id="f-office-name" v-model="form.office_name" class="input" :class="{ invalid: errors.office_name }" placeholder="請輸入姓名" autocomplete="name" maxlength="40" :aria-invalid="!!errors.office_name" aria-describedby="e-office-name" />
          <p id="e-office-name" class="error" role="alert">{{ errors.office_name }}</p>
        </div>
        <div class="field">
          <label for="f-deliver-by" class="label">希望幾點前送達 <span class="tag">選填</span></label>
          <div class="select-wrap">
            <select id="f-deliver-by" v-model="form.deliver_by" class="input num" :class="{ placeholder: !form.deliver_by }">
              <option value="">不指定</option>
              <option v-for="t in DELIVER_TIMES" :key="t" :value="t">{{ t }} 前</option>
            </select>
            <AppIcon name="chevron-down" class="select-icon" />
          </div>
          <p class="error" aria-hidden="true" />
        </div>
      </template>

      <!-- 格式 1：社區取貨 -->
      <template v-else-if="!isDelivery">
        <div v-if="subs.length" class="field">
          <label for="f-sub-community" class="label">社區名稱</label>
          <div class="select-wrap">
            <select id="f-sub-community" v-model="form.sub_community" class="input" :class="{ invalid: errors.sub_community, placeholder: !form.sub_community }" :aria-invalid="!!errors.sub_community" aria-describedby="e-sub-community">
              <option value="" disabled>請選擇社區</option>
              <option v-for="n in subs" :key="n" :value="n">{{ n }}</option>
            </select>
            <AppIcon name="chevron-down" class="select-icon" />
          </div>
          <p id="e-sub-community" class="error" role="alert">{{ errors.sub_community }}</p>
        </div>
        <div v-if="FEATURES.collectName" class="field">
          <label for="f-name" class="label">訂購人</label>
          <input id="f-name" v-model="form.name" class="input" :class="{ invalid: errors.name }" placeholder="請輸入姓名" autocomplete="name" :aria-invalid="!!errors.name" aria-describedby="e-name" />
          <p id="e-name" class="error" role="alert">{{ errors.name }}</p>
        </div>
        <div class="field">
          <label for="f-unit" class="label">戶別</label>
          <input id="f-unit" v-model="form.unit" class="input" :class="{ invalid: errors.unit }" placeholder="例 A8 或 A8-2" :aria-invalid="!!errors.unit" aria-describedby="e-unit" />
          <p id="e-unit" class="error" role="alert">{{ errors.unit }}</p>
        </div>
      </template>

      <!-- 格式 2：宅配 -->
      <template v-else>
        <div class="field">
          <label for="f-buyer-name" class="label">訂購人姓名</label>
          <input id="f-buyer-name" v-model="form.buyer_name" class="input" :class="{ invalid: errors.buyer_name }" placeholder="請輸入姓名" autocomplete="name" maxlength="40" :aria-invalid="!!errors.buyer_name" aria-describedby="e-buyer-name" />
          <p id="e-buyer-name" class="error" role="alert">{{ errors.buyer_name }}</p>
        </div>
        <div class="field">
          <label for="f-buyer-phone" class="label">電話</label>
          <input id="f-buyer-phone" v-model="form.buyer_phone" class="input num" :class="{ invalid: errors.buyer_phone }" type="tel" inputmode="tel" placeholder="手機或市話，例 0912345678" autocomplete="tel" maxlength="20" :aria-invalid="!!errors.buyer_phone" aria-describedby="e-buyer-phone" />
          <p id="e-buyer-phone" class="error" role="alert">{{ errors.buyer_phone }}</p>
        </div>

        <template v-for="blk in addrBlocks" :key="blk.key">
          <template v-if="blk.key === 'recipient'">
            <label class="check-row">
              <input v-model="form.has_recipient" type="checkbox" />
              <span>收件人與訂購人不同</span>
            </label>
          </template>
          <template v-if="blk.show">
            <template v-if="blk.key === 'recipient'">
              <div class="field">
                <label for="f-recipient-name" class="label">收件人姓名</label>
                <input id="f-recipient-name" v-model="form.recipient_name" class="input" :class="{ invalid: errors.recipient_name }" placeholder="請輸入收件人姓名" maxlength="40" :aria-invalid="!!errors.recipient_name" aria-describedby="e-recipient-name" />
                <p id="e-recipient-name" class="error" role="alert">{{ errors.recipient_name }}</p>
              </div>
              <div class="field">
                <label for="f-recipient-phone" class="label">收件人電話</label>
                <input id="f-recipient-phone" v-model="form.recipient_phone" class="input num" :class="{ invalid: errors.recipient_phone }" type="tel" inputmode="tel" placeholder="手機或市話" maxlength="20" :aria-invalid="!!errors.recipient_phone" aria-describedby="e-recipient-phone" />
                <p id="e-recipient-phone" class="error" role="alert">{{ errors.recipient_phone }}</p>
              </div>
            </template>
            <fieldset class="field addr" :aria-describedby="`e-${blk.key}-address`">
              <legend class="label">{{ blk.label }}</legend>
              <div class="addr-row">
                <div class="select-wrap">
                  <label :for="`f-${blk.key}-city`" class="sr-only">縣市</label>
                  <select :id="`f-${blk.key}-city`" v-model="form[`${blk.key}_city`]" class="input" :class="{ placeholder: !form[`${blk.key}_city`], invalid: errors[`${blk.key}_address`] && !form[`${blk.key}_city`] }">
                    <option value="" disabled>請選擇縣市</option>
                    <option v-for="c in TW_CITIES" :key="c" :value="c">{{ c }}</option>
                  </select>
                  <AppIcon name="chevron-down" class="select-icon" />
                </div>
                <div class="select-wrap">
                  <label :for="`f-${blk.key}-district`" class="sr-only">鄉鎮市區</label>
                  <select :id="`f-${blk.key}-district`" v-model="form[`${blk.key}_district`]" class="input" :class="{ placeholder: !form[`${blk.key}_district`], invalid: errors[`${blk.key}_address`] && form[`${blk.key}_city`] && !form[`${blk.key}_district`] }" :disabled="!form[`${blk.key}_city`]">
                    <option value="" disabled>請選擇區域</option>
                    <option v-for="d in districtsOf(blk.key)" :key="d" :value="d">{{ d }}</option>
                  </select>
                  <AppIcon name="chevron-down" class="select-icon" />
                </div>
              </div>
              <p v-if="zipOf(form[`${blk.key}_city`], form[`${blk.key}_district`])" class="zip num">郵遞區號 {{ zipOf(form[`${blk.key}_city`], form[`${blk.key}_district`]) }}</p>
              <label :for="`f-${blk.key}-address`" class="sr-only">詳細地址</label>
              <input :id="`f-${blk.key}-address`" v-model="form[`${blk.key}_address`]" class="input addr-detail" :class="{ invalid: errors[`${blk.key}_address`] && !form[`${blk.key}_address`].trim() }" placeholder="路名、巷弄、門牌、樓層" maxlength="120" />
              <p :id="`e-${blk.key}-address`" class="error" role="alert">{{ errors[`${blk.key}_address`] }}</p>
            </fieldset>
          </template>
        </template>
        <p class="ship-note">
          <AppIcon name="box" :size="16" />
          <span>免運地區：{{ freeText || '無' }}；其他地區宅配費 {{ money(site.community?.shipping_fee || 0) }}。</span>
        </p>
      </template>

      <!-- 出貨日期 -->
      <div class="field">
        <label for="f-date" class="label">出貨日期</label>
        <template v-if="isOpenDate">
          <input id="f-date" v-model="form.date" type="date" class="input num" :class="{ invalid: errors.date, placeholder: !form.date }" :min="openRange.min" :max="openRange.max" :aria-invalid="!!errors.date" aria-describedby="e-date" />
          <p v-if="!errors.date" class="hint-line">可選 {{ fmt(openRange.min) }}～{{ fmt(openRange.max) }}</p>
        </template>
        <div v-else class="select-wrap">
          <select id="f-date" v-model="form.date" class="input" :class="{ invalid: errors.date, placeholder: !form.date }" :aria-invalid="!!errors.date" aria-describedby="e-date">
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
            <input :id="p.value === payments[0]?.value ? 'f-payment' : undefined" v-model="form.payment" type="radio" name="payment" :value="p.value" class="sr-only" />
            <span class="radio" aria-hidden="true" />
            <span class="opt-text">
              {{ p.label }}
              <small v-if="p.note" class="opt-note">{{ p.note }}</small>
            </span>
          </label>
        </div>
        <p id="e-payment" class="error" role="alert">{{ errors.payment }}</p>
      </fieldset>

      <div class="field">
        <label for="f-note" class="label">備註 <span class="tag">選填</span></label>
        <textarea id="f-note" v-model="form.note" class="input note" rows="3" maxlength="300" :placeholder="isOffice ? '例：請送 XX 部門、請放櫃檯或會議室' : '例：請放管理室、下午才在家'" />
        <p class="error" aria-hidden="true" />
      </div>

      <div ref="tsEl" class="ts-box" />
      <button type="submit" class="sr-only" tabindex="-1">送出</button>
    </form>

    <footer class="dock">
      <div v-if="isDelivery" class="breakdown num">
        <span>商品小計 {{ money(cart.total) }}</span>
        <span>運費 {{ fee === null ? '選擇地址後計算' : fee === 0 ? '免運' : money(fee) }}</span>
      </div>
      <div class="sum">
        <span class="count num">{{ cart.count }} 件商品</span>
        <span class="total">
          <span class="total-label">訂單總計</span>
          <strong class="num">{{ money(grand) }}</strong>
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
.addr {
  margin-bottom: 6px;
}
.addr-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.addr-detail {
  margin-top: 10px;
}
.zip {
  margin: 6px 2px 0;
  font-size: 0.82rem;
  color: var(--muted);
}
.check-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  margin: 0 0 8px;
  font-weight: 700;
  cursor: pointer;
}
.check-row input {
  width: 22px;
  height: 22px;
  accent-color: var(--primary);
}
.ship-note {
  display: flex;
  gap: 8px;
  margin: -4px 0 18px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
  color: var(--ink-soft);
  font-size: 0.85rem;
  line-height: 1.5;
}
.ship-note :deep(svg) {
  flex: none;
  margin-top: 2px;
  color: var(--primary-ink);
}
.hint-line {
  margin: 6px 2px 0;
  font-size: 0.85rem;
  color: var(--muted);
}
.note {
  min-height: 84px;
  padding: 12px 18px;
  resize: vertical;
  line-height: 1.5;
}
.breakdown {
  display: flex;
  justify-content: space-between;
  margin-bottom: 6px;
  font-size: 0.88rem;
  color: var(--muted);
}
.scroll {
  flex: 1 0 auto;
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
  position: sticky;
  bottom: 0;
  z-index: 8;
  background: rgba(247, 241, 231, 0.92);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid var(--line);
  padding: 12px 22px calc(10px + var(--safe-bottom));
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
.opt-text {
  display: inline-flex;
  flex-direction: column;
  line-height: 1.3;
}
.opt-note {
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--muted);
}
.ts-box:not(:empty) {
  display: flex;
  justify-content: center;
  margin-top: 4px;
}
</style>
