<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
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
import { shippingFee, validPhone, openDateRange, freeZoneText, SHIP_SLOTS } from '../utils/shipping'
import { TW_DISTRICTS } from '../data/twDistricts'
import { money } from '../utils/format'
import AddressFields from '../components/AddressFields.vue'
import PageHeader from '../components/PageHeader.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const router = useRouter()
const community = useCommunity()
const site = useSiteStore()
const base = useBase()
const slug = String(router.currentRoute.value.params.slug)
site.load(slug)
// 社區設定載入後才顯示表單：否則會先出現預設的格式與付款方式（例如沒開放的 LINE Pay）
const ready = computed(() => site.community?.slug === slug)
const loadFailed = computed(() => !ready.value && !site.loading && !!site.error)

// 訂購資訊格式：unit 社區取貨（戶別）／office 辦公室（訂購人＋幾點前送達）／delivery 宅配（訂購人姓名電話地址）
const isDelivery = computed(() => site.community?.order_form === 'delivery')
const isOffice = computed(() => site.community?.order_form === 'office')
const isOpenDate = computed(() => site.community?.date_mode === 'open')

// 辦公室：希望幾點前送達（24 小時制，08:00～20:00 每半小時）
const DELIVER_TIMES = Array.from({ length: 25 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

// 不記住、也不自動帶入客人填過的資料（姓名、電話、地址…），避免客人覺得個資被留存；並清掉舊版留在手機上的
localStorage.removeItem('ffc-profile-v1')

const form = reactive({
  name: '',
  unit: '',
  sub_community: '',
  office_name: '',
  deliver_by: '',
  date: '',
  payment: '',
  note: '',
  buyer_name: '',
  buyer_phone: '',
  buyer_city: '',
  buyer_district: '',
  buyer_address: '',
  has_recipient: false,
  recipient_name: '',
  recipient_phone: '',
  recipient_city: '',
  recipient_district: '',
  recipient_address: '',
  ship_slot: '',
  sender_name: '',
  sender_phone: '',
})
// 社區取貨、辦公室：社區有開啟時，可以改寄給其他收件人（例如送禮）；訂購人與付款方式不變，運費加進訂單
const canShip = computed(() => !isDelivery.value && !!site.community?.allow_ship)
const shipOther = computed(() => canShip.value && form.has_recipient)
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
// 表單等社區設定載入後才出現，所以等驗證元件的位置出現再建立
watch(tsEl, (el) => {
  if (!turnstileEnabled() || !el || tsLoad) return
  tsLoad = mountTurnstile(el)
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
// 選好的付款方式若被後台關閉就清掉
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
const fee = computed(() => (isDelivery.value || shipOther.value ? shippingFee(site.community, shipCity.value, shipDistrict.value) : 0))
const grand = computed(() => cart.total + (fee.value || 0))
const freeText = computed(() => freeZoneText(site.community?.free_zones))

// 檢查規則：回傳錯誤訊息或空字串
const filled = (v) => String(v ?? '').trim() !== ''
const recipientRules = {
  recipient_name: () => (filled(form.recipient_name) ? '' : '請輸入收件人姓名'),
  recipient_phone: () => (validPhone(form.recipient_phone) ? '' : '請輸入正確的電話（手機或市話）'),
  recipient_address: () =>
    form.recipient_city && form.recipient_district && filled(form.recipient_address) ? '' : '請選擇縣市、區並填寫詳細地址',
}
const rules = computed(() => {
  const r = {}
  if (isDelivery.value) {
    r.buyer_name = () => (filled(form.buyer_name) ? '' : '請輸入訂購人姓名')
    r.buyer_phone = () => (validPhone(form.buyer_phone) ? '' : '請輸入正確的電話（手機或市話）')
    r.buyer_address = () =>
      form.buyer_city && form.buyer_district && filled(form.buyer_address) ? '' : '請選擇縣市、區並填寫詳細地址'
    if (form.has_recipient) Object.assign(r, recipientRules)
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
  if (shipOther.value) {
    r.sender_name = () => (filled(form.sender_name) ? '' : '請輸入寄件人姓名')
    r.sender_phone = () => (validPhone(form.sender_phone) ? '' : '請輸入正確的電話（手機或市話）')
    Object.assign(r, recipientRules)
  }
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
  if (!ready.value) return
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
    const order = {
      community_slug: slug,
      community: community.value,
      customer_name: delivery ? form.buyer_name.trim() : office ? form.office_name.trim() : FEATURES.collectName ? form.name.trim() : '',
      unit: delivery || office ? '' : form.unit.trim(),
      sub_community: !delivery && !office && subs.value.length ? form.sub_community : '',
      deliver_by: office && !shipOther.value ? form.deliver_by : '',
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
          }
        : {}),
      ...((delivery || shipOther.value) && form.has_recipient
        ? {
            has_recipient: true,
            recipient_name: form.recipient_name.trim(),
            recipient_phone: form.recipient_phone.trim(),
            recipient_city: form.recipient_city,
            recipient_district: form.recipient_district,
            recipient_address: form.recipient_address.trim(),
          }
        : { has_recipient: false }),
      ship_slot: shipOther.value ? form.ship_slot : '',
      sender_name: shipOther.value ? form.sender_name.trim() : '',
      sender_phone: shipOther.value ? form.sender_phone.trim() : '',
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

    <div v-if="!ready" class="scroll">
      <div v-if="site.notFound" class="state" role="alert">
        <p>找不到這個社區，請確認網址是否正確。</p>
      </div>
      <div v-else-if="loadFailed" class="state" role="alert">
        <p>載入失敗，請檢查網路後再試一次。</p>
        <button type="button" class="retry" @click="site.load(slug, true)">重新載入</button>
      </div>
      <div v-else aria-busy="true" aria-label="訂購資訊載入中">
        <div v-for="n in 4" :key="n" class="sk">
          <span class="sk-label" />
          <span class="sk-input" />
        </div>
      </div>
    </div>

    <form v-else class="scroll" novalidate @submit.prevent="submit">
      <!-- 格式：辦公室 -->
      <template v-if="isOffice">
        <div class="field">
          <label for="f-office-name" class="label">訂購人</label>
          <input id="f-office-name" v-model="form.office_name" class="input" :class="{ invalid: errors.office_name }" placeholder="請輸入姓名" autocomplete="off" maxlength="40" :aria-invalid="!!errors.office_name" aria-describedby="e-office-name" />
          <p id="e-office-name" class="error" role="alert">{{ errors.office_name }}</p>
        </div>
        <div class="field">
          <label for="f-deliver-by" class="label">希望幾點前送達 <span class="tag">選填</span></label>
          <div class="select-wrap">
            <select id="f-deliver-by" v-model="form.deliver_by" class="input num" :class="{ placeholder: !form.deliver_by }" :disabled="shipOther">
              <option value="">不指定</option>
              <option v-for="t in DELIVER_TIMES" :key="t" :value="t">{{ t }} 前</option>
            </select>
            <AppIcon name="chevron-down" class="select-icon" />
          </div>
          <p class="error muted-line">{{ shipOther ? '使用宅配服務時不適用，請改選下方的送達時段' : '' }}</p>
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
          <input id="f-name" v-model="form.name" class="input" :class="{ invalid: errors.name }" placeholder="請輸入姓名" autocomplete="off" :aria-invalid="!!errors.name" aria-describedby="e-name" />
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
          <input id="f-buyer-name" v-model="form.buyer_name" class="input" :class="{ invalid: errors.buyer_name }" placeholder="請輸入姓名" autocomplete="off" maxlength="40" :aria-invalid="!!errors.buyer_name" aria-describedby="e-buyer-name" />
          <p id="e-buyer-name" class="error" role="alert">{{ errors.buyer_name }}</p>
        </div>
        <div class="field">
          <label for="f-buyer-phone" class="label">電話</label>
          <input id="f-buyer-phone" v-model="form.buyer_phone" class="input num" :class="{ invalid: errors.buyer_phone }" type="tel" inputmode="tel" placeholder="手機或市話，例 0912345678" autocomplete="off" maxlength="20" :aria-invalid="!!errors.buyer_phone" aria-describedby="e-buyer-phone" />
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
            <AddressFields :form="form" :errors="errors" :who="blk.key" :label="blk.label" />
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
        <p id="e-date" class="error" role="alert">{{ !isOpenDate && site.community && !dates.length ? '目前沒有可選的出貨日期，請聯絡團主' : errors.date }}</p>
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

      <!-- 寄給其他收件人（社區有開啟時） -->
      <template v-if="canShip">
        <label class="check-row">
          <input id="f-ship-other" v-model="form.has_recipient" type="checkbox" />
          <span>宅配服務 <small>宅配到指定地址</small></span>
        </label>
        <section v-if="shipOther" class="waybill" aria-labelledby="wb-title">
          <header class="wb-head">
            <h2 id="wb-title" class="serif"><AppIcon name="box" :size="20" /> 宅配單</h2>
          </header>
          <h3 class="wb-part">寄件人</h3>
          <div class="field">
            <label for="f-sender-name" class="label">寄件人姓名</label>
            <input id="f-sender-name" v-model="form.sender_name" class="input" :class="{ invalid: errors.sender_name }" placeholder="請輸入寄件人姓名" autocomplete="off" maxlength="40" :aria-invalid="!!errors.sender_name" aria-describedby="e-sender-name" />
            <p id="e-sender-name" class="error" role="alert">{{ errors.sender_name }}</p>
          </div>
          <div class="field">
            <label for="f-sender-phone" class="label">寄件人電話</label>
            <input id="f-sender-phone" v-model="form.sender_phone" class="input num" :class="{ invalid: errors.sender_phone }" type="tel" inputmode="tel" placeholder="手機或市話，例 0912345678" autocomplete="off" maxlength="20" :aria-invalid="!!errors.sender_phone" aria-describedby="e-sender-phone" />
            <p id="e-sender-phone" class="error" role="alert">{{ errors.sender_phone }}</p>
          </div>
          <h3 class="wb-part">收件人</h3>
          <AddressFields :form="form" :errors="errors" who="recipient" label="收件人地址" />
          <div class="field">
            <label for="f-ship-slot" class="label">希望送達時段 <span class="tag">選填</span></label>
            <div class="select-wrap">
              <select id="f-ship-slot" v-model="form.ship_slot" class="input" :class="{ placeholder: !form.ship_slot }">
                <option value="">不指定</option>
                <option v-for="t in SHIP_SLOTS" :key="t.id" :value="t.id">{{ t.label }}</option>
              </select>
              <AppIcon name="chevron-down" class="select-icon" />
            </div>
            <p class="error" aria-hidden="true" />
          </div>
          <p class="ship-note">
            <AppIcon name="box" :size="16" />
            <span>
              免運地區：{{ freeText || '無' }}；其他地區宅配費 {{ money(site.community?.shipping_fee || 0) }}。<br />
              一張訂單寄一個地址。
            </span>
          </p>
        </section>
      </template>

      <div class="field">
        <label for="f-note" class="label">備註 <span class="tag">選填</span></label>
        <textarea id="f-note" v-model="form.note" class="input note" rows="3" maxlength="300" :placeholder="isOffice ? '例：請送 XX 部門、請放櫃檯或會議室' : '例：請放管理室、下午才在家'" />
        <p class="error" aria-hidden="true" />
      </div>

      <div ref="tsEl" class="ts-box" />
      <button type="submit" class="sr-only" tabindex="-1">送出</button>
    </form>

    <footer class="dock">
      <div v-if="isDelivery || shipOther" class="breakdown num">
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
      <button type="button" class="btn-primary" :disabled="submitting || !ready" @click="submit">
        <template v-if="paying"><span class="spinner" aria-hidden="true" /> 前往 LINE Pay…</template>
        <template v-else-if="submitting"><span class="spinner" aria-hidden="true" /> 送出中…</template>
        <template v-else>送出訂單 <AppIcon name="arrow-right" /></template>
      </button>
    </footer>
  </div>
</template>

<style scoped src="../components/form-fields.css"></style>
<style scoped>
.state {
  margin: 60px 0;
  text-align: center;
  color: var(--muted);
}
.state p {
  margin: 0;
}
.retry {
  display: block;
  min-height: 44px;
  margin: 14px auto 0;
  padding: 0 22px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  color: var(--primary-ink);
  font-weight: 700;
}
.sk {
  margin-bottom: 42px;
}
.sk span {
  display: block;
  border-radius: var(--radius-sm);
  background: linear-gradient(100deg, var(--sand-1) 30%, #f4ede2 50%, var(--sand-1) 70%);
  background-size: 250% 100%;
  animation: shimmer 1.3s linear infinite;
}
.sk .sk-label {
  width: 84px;
  height: 20px;
  margin-bottom: 14px;
  border-radius: 6px;
}
.sk .sk-input {
  height: 56px;
}
@keyframes shimmer {
  to {
    background-position: -150% 0;
  }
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
.check-row small {
  margin-left: 4px;
  color: var(--muted);
  font-size: 0.85rem;
  font-weight: 500;
}
.waybill {
  margin: 0 0 22px;
  padding: 18px 16px 4px;
  border: 1.5px dashed var(--line-strong, #d9c5a9);
  border-radius: var(--radius-sm);
  background: var(--surface);
}
.wb-head h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 1.25rem;
  letter-spacing: 0.08em;
}
.wb-head h2 :deep(svg) {
  color: var(--primary-ink);
}
.wb-part {
  margin: 18px 0 12px;
  padding: 6px 12px;
  border-radius: 8px;
  background: var(--sand-1);
  color: var(--primary-ink);
  font-size: 0.95rem;
  font-weight: 700;
  letter-spacing: 0.1em;
}
.waybill .ship-note {
  margin: 0 0 14px;
}
.error.muted-line {
  color: var(--muted);
}
.input:disabled {
  opacity: 0.55;
  cursor: not-allowed;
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
.tag {
  padding: 3px 12px;
  border-radius: var(--radius-pill);
  background: var(--surface-sunk);
  color: var(--muted);
  font-size: 0.8rem;
  font-weight: 500;
}

.input.readonly {
  background: var(--surface-sunk);
  color: var(--muted);
  box-shadow: var(--shadow-inset);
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
