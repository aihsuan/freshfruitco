import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchSettings } from '../services/api'
import { isoDate } from '../data/demoDb'

// 前台讀取後台的團購設定
export const useSiteStore = defineStore('site', () => {
  const settings = ref(null)
  let pending = null

  function load() {
    pending ||= fetchSettings()
      .then((s) => (settings.value = s))
      .catch(() => (settings.value = null))
    return pending
  }

  // 下單時段：未設定時視為開放
  const orderState = computed(() => {
    const s = settings.value
    if (!s) return 'open'
    const now = new Date()
    if (s.order_open_at && now < new Date(s.order_open_at)) return 'before'
    if (s.order_close_at && now > new Date(s.order_close_at)) return 'after'
    return 'open'
  })

  // 客戶可選的出貨日期：今天以後
  const deliveryDates = computed(() => {
    const today = isoDate(new Date())
    return (settings.value?.delivery_dates || []).filter((d) => d > today).sort()
  })

  return { settings, load, orderState, deliveryDates }
})
