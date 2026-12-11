import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { fetchStorefront } from '../services/api'
import { isoDate } from '../data/demoDb'

// 前台：目前社區（由網址代號決定）的設定、商品、Banner
export const useSiteStore = defineStore('site', () => {
  const slug = ref('')
  const community = ref(null)
  const products = ref([])
  const banners = ref([])
  const loading = ref(false)
  const error = ref('')
  const notFound = ref(false)
  let pending = null
  let loadedSlug = ''

  function load(s, force = false) {
    if (!s) return Promise.resolve()
    if (!force && s === loadedSlug && pending) return pending
    slug.value = s
    loadedSlug = s
    loading.value = true
    error.value = ''
    notFound.value = false
    pending = fetchStorefront(s)
      .then((data) => {
        if (s !== loadedSlug) return
        if (!data) {
          notFound.value = true
          community.value = null
          products.value = []
          banners.value = []
          return
        }
        community.value = data.community
        products.value = data.products
        banners.value = data.banners
      })
      .catch(() => {
        if (s === loadedSlug) error.value = '商品載入失敗，請稍後再試'
      })
      .finally(() => {
        if (s === loadedSlug) loading.value = false
      })
    return pending
  }

  // 下單時段：未設定時視為開放
  const orderState = computed(() => {
    const c = community.value
    if (!c) return 'open'
    if (c.is_paused) return 'paused'
    const now = new Date()
    if (c.order_open_at && now < new Date(c.order_open_at)) return 'before'
    if (c.order_close_at && now > new Date(c.order_close_at)) return 'after'
    return 'open'
  })

  // 客戶可選的出貨日期：後台設定的日期，含當天（要停止當天下單就移除日期或設截止時間）
  const deliveryDates = computed(() => {
    const today = isoDate(new Date())
    return (community.value?.delivery_dates || []).filter((d) => d >= today).sort()
  })

  // 相容舊程式：settings 物件
  const settings = computed(() =>
    community.value
      ? {
          logo_url: community.value.logo_url,
          community_name: community.value.name,
          payment_methods: community.value.payment_methods,
        }
      : null,
  )

  return { slug, community, products, banners, loading, error, notFound, load, orderState, deliveryDates, settings }
})
