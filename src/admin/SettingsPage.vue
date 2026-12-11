<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { fetchBanners, saveBanner, deleteBanner, saveCommunity, setDefaultCommunity } from '../services/api'
import { MEDIA } from '../config/media'
import { isoDate } from '../data/demoDb'
import { normalizePayments, PAYMENT_DEFAULTS } from '../utils/payments'
import { useAdminStore } from '../stores/admin'
import { useToast } from './useToast'
import AppIcon from '../components/AppIcon.vue'
import { TW_CITIES, TW_DISTRICTS } from '../data/twDistricts'
import BottomSheet from './components/BottomSheet.vue'
import ImageUpload from './components/ImageUpload.vue'
import ErrorLogPanel from './components/ErrorLogPanel.vue'
import PrinterPanel from './components/PrinterPanel.vue'

const { toast } = useToast()
const store = useAdminStore()
const clone = (v) => JSON.parse(JSON.stringify(v))
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,30}$/
const RESERVED = ['admin', 'cart', 'checkout', 'done', 'assets', 'api']

const blank = () => ({
  id: '',
  name: '',
  slug: '',
  is_active: true,
  logo_url: '',
  order_open_at: '',
  order_close_at: '',
  delivery_dates: [],
  payment_methods: normalizePayments(),
  is_paused: false,
  order_form: 'unit',
  date_mode: 'fixed',
  open_date_from: 1,
  open_date_to: 10,
  allow_ship: false, // 社區取貨、辦公室：可寄給其他收件人
  shipping_fee: 200,
  free_zones: { 臺中市: ['大里區', '霧峰區', '烏日區', '太平區', '南屯區', '西屯區', '西區', '中區', '東區', '北區', '南區', '北屯區'] },
  share_image_url: '',
  tagline: '',
  show_intro: false,
  intro: '',
  contact_phone: '',
  contact_line: '',
  enable_lookup: false,
  sub_communities: [],
})

// 目前選的社區的設定（表單）
const settings = reactive(blank())
const saving = ref(false)
const dirty = ref(false)
const errors = reactive({})
const newDate = ref('')
const touch = () => (dirty.value = true)

watch(
  () => store.current,
  (c) => {
    Object.keys(errors).forEach((k) => delete errors[k])
    Object.assign(settings, blank(), c ? clone(c) : {})
    settings.payment_methods = normalizePayments(settings.payment_methods)
    dirty.value = false
  },
  { immediate: true },
)

const siteUrl = (slug) => `${window.location.origin}/${slug}`
// 代號欄前面顯示的網域（太長時從前面省略）
const hostPrefix = `${window.location.host}/`
async function copyUrl(slug) {
  try {
    await navigator.clipboard.writeText(siteUrl(slug))
    toast('已複製社區網址')
  } catch {
    toast('複製失敗，請手動選取')
  }
}

// 目前下單狀態
const orderState = computed(() => {
  if (settings.is_paused) return { label: '暫停中', tone: 'warn' }
  const now = new Date()
  const open = settings.order_open_at && new Date(settings.order_open_at)
  const close = settings.order_close_at && new Date(settings.order_close_at)
  if (open && now < open) return { label: '尚未開放', tone: 'muted' }
  if (close && now > close) return { label: '已截止', tone: 'warn' }
  return { label: '開放下單中', tone: 'ok' }
})

const today = isoDate(new Date())
const weekday = ['日', '一', '二', '三', '四', '五', '六']
const fmtDate = (iso) => {
  const d = new Date(iso + 'T00:00')
  return `${d.getMonth() + 1}/${d.getDate()}（${weekday[d.getDay()]}）`
}

/* 子社區（社區取貨格式）：多個社區共用同一個團購時，前台結帳讓客人選社區名稱 */
function addSub() {
  settings.sub_communities = [...(settings.sub_communities || []), '']
  touch()
  setTimeout(() => document.getElementById(`sub-${settings.sub_communities.length - 1}`)?.focus(), 0)
}
function removeSub(i) {
  settings.sub_communities = settings.sub_communities.filter((_, k) => k !== i)
  touch()
}
function moveSub(i, d) {
  const list = [...settings.sub_communities]
  const j = i + d
  if (j < 0 || j >= list.length) return
  ;[list[i], list[j]] = [list[j], list[i]]
  settings.sub_communities = list
  touch()
}

function addDate() {
  if (!newDate.value) return
  if (!settings.delivery_dates.includes(newDate.value)) {
    settings.delivery_dates = [...settings.delivery_dates, newDate.value].sort()
    touch()
  }
  newDate.value = ''
}
function removeDate(d) {
  settings.delivery_dates = settings.delivery_dates.filter((x) => x !== d)
  touch()
}

function slugError(slug, selfId) {
  const s = (slug || '').trim().toLowerCase()
  if (!SLUG_RE.test(s)) return '只能用小寫英文、數字和 -，2～31 個字，開頭不能是 -'
  if (RESERVED.includes(s)) return '這個代號是系統保留字，請換一個'
  if (store.communities.some((c) => c.slug === s && c.id !== selfId)) return '這個代號已經有社區使用'
  return ''
}

function validate() {
  Object.keys(errors).forEach((k) => delete errors[k])
  if (!settings.name.trim()) errors.name = '請輸入社區名稱'
  const se = slugError(settings.slug, settings.id)
  if (se) errors.slug = se
  if (!settings.order_open_at || !settings.order_close_at) errors.window = '請設定開放與截止時間'
  else if (settings.order_close_at <= settings.order_open_at) errors.window = '截止時間要晚於開放時間'
  if (settings.date_mode === 'fixed' && !settings.delivery_dates.some((d) => d >= today))
    errors.dates = '至少要有一個今天以後的出貨日期'
  if (settings.date_mode === 'open') {
    const a = Number(settings.open_date_from)
    const b = Number(settings.open_date_to)
    if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b > 120 || b < a) errors.openRange = '請設定正確的天數範圍（例如 1～10 天）'
  }
  if (settings.show_intro && !settings.intro.trim()) errors.intro = '開啟簡介時請填寫社區介紹'
  if (shipOn.value && (String(settings.shipping_fee ?? '').trim() === '' || !Number.isInteger(Number(settings.shipping_fee)) || Number(settings.shipping_fee) < 0))
    errors.fee = '請輸入宅配費（整數，可以是 0）'
  const pm = settings.payment_methods
  if (settings.order_form === 'unit') {
    const subs = (settings.sub_communities || []).map((x) => x.trim())
    if (subs.some((x) => !x)) errors.subs = '子社區名稱不能空白，不需要的請按 ✕ 移除'
    else if (new Set(subs).size !== subs.length) errors.subs = '子社區名稱不能重複'
  }
  if (!PAYMENT_DEFAULTS.some((d) => pm[d.id].enabled)) errors.payment = '至少開啟一種付款方式'
  for (const d of PAYMENT_DEFAULTS) if (pm[d.id].enabled && !pm[d.id].label.trim()) errors['pay_' + d.id] = '請輸入付款方式名稱'
  return Object.keys(errors).length === 0
}

async function save() {
  if (!validate()) {
    toast('有欄位需要修正')
    return
  }
  const original = store.current
  if (original && original.slug !== settings.slug.trim().toLowerCase()) {
    if (!confirm(`網址代號從「${original.slug}」改成「${settings.slug.trim().toLowerCase()}」後，舊的社區網址會失效，已經分享出去的連結要重新傳。確定修改？`)) return
  }
  saving.value = true
  try {
    const pm = {}
    for (const d of PAYMENT_DEFAULTS) pm[d.id] = { ...settings.payment_methods[d.id], label: settings.payment_methods[d.id].label.trim() }
    settings.sub_communities = (settings.sub_communities || []).map((x) => x.trim())
    const saved = await saveCommunity({
      ...clone(settings),
      payment_methods: pm,
      shipping_fee: Number(settings.shipping_fee),
      open_date_from: Number(settings.open_date_from),
      open_date_to: Number(settings.open_date_to),
    })
    const i = store.communities.findIndex((c) => c.id === saved.id)
    if (i >= 0) store.communities[i] = saved
    dirty.value = false
    toast('社區設定已儲存')
  } catch (e) {
    toast(e.message || '儲存失敗，請再試一次')
  } finally {
    saving.value = false
  }
}

// 會用到運費的設定：宅配格式，或社區取貨／辦公室開放寄給其他收件人
const shipOn = computed(() => settings.order_form === 'delivery' || settings.allow_ship)

/* ---------- 免運地區（縣市＋區） ---------- */
const zoneCity = ref('臺中市')
const zoneDistricts = computed(() => TW_DISTRICTS[zoneCity.value] || [])
const zoneList = computed(() =>
  Object.entries(settings.free_zones || {}).flatMap(([c, list]) => (list || []).map((d) => ({ city: c, district: d }))),
)
const isFree = (c, d) => (settings.free_zones?.[c] || []).includes(d)
function toggleZone(c, d) {
  const zones = clone(settings.free_zones || {})
  const list = zones[c] || []
  zones[c] = list.includes(d) ? list.filter((x) => x !== d) : [...list, d]
  if (!zones[c].length) delete zones[c]
  settings.free_zones = zones
  touch()
}
function setCityAll(on) {
  const zones = clone(settings.free_zones || {})
  if (on) zones[zoneCity.value] = [...zoneDistricts.value]
  else delete zones[zoneCity.value]
  settings.free_zones = zones
  touch()
}

/* ---------- 首頁預設社區（沒有代號的網址導到這裡） ---------- */
const defaultId = computed(() => store.communities.find((c) => c.is_active)?.id)
async function makeDefault(c) {
  if (!c.is_active) return toast('停用中的社區不能設為首頁預設')
  try {
    await setDefaultCommunity(c.id)
    await store.load(true)
    toast(`首頁 ${window.location.host}/ 會導到「${c.name}」`)
  } catch (e) {
    toast(e.message || '設定失敗，請再試一次')
  }
}

/* ---------- 新增社區 ---------- */
const newOpen = ref(false)
const creating = ref(false)
const newForm = reactive({ name: '', slug: '', copy_from: '' })
const newErrors = reactive({})

function openNew() {
  Object.assign(newForm, { name: '', slug: '', copy_from: store.current?.id || store.communities[0]?.id || '' })
  Object.keys(newErrors).forEach((k) => delete newErrors[k])
  newOpen.value = true
}

async function createCommunity() {
  Object.keys(newErrors).forEach((k) => delete newErrors[k])
  if (!newForm.name.trim()) newErrors.name = '請輸入社區名稱'
  const se = slugError(newForm.slug, null)
  if (se) newErrors.slug = se
  if (Object.keys(newErrors).length) return
  creating.value = true
  try {
    // 從來源社區複製團購設定（開放時間、出貨日期、付款方式、Logo）與商品設定
    const src = store.communities.find((c) => c.id === newForm.copy_from)
    const base = src
      ? {
          logo_url: src.logo_url,
          order_open_at: src.order_open_at,
          order_close_at: src.order_close_at,
          delivery_dates: [...(src.delivery_dates || [])],
          payment_methods: clone(src.payment_methods),
          order_form: src.order_form,
          date_mode: src.date_mode,
          open_date_from: src.open_date_from,
          open_date_to: src.open_date_to,
          shipping_fee: src.shipping_fee,
          free_zones: clone(src.free_zones || {}),
          share_image_url: src.share_image_url || '',
          tagline: src.tagline || '',
          show_intro: !!src.show_intro,
          intro: src.intro || '',
          contact_phone: src.contact_phone || '',
          contact_line: src.contact_line || '',
          enable_lookup: !!src.enable_lookup,
          sub_communities: [...(src.sub_communities || [])],
        }
      : { ...blank(), id: undefined }
    const saved = await saveCommunity({
      ...base,
      name: newForm.name.trim(),
      slug: newForm.slug.trim().toLowerCase(),
      is_active: true,
      copy_from: newForm.copy_from || null,
    })
    newOpen.value = false
    await store.load(true)
    store.setScope(saved.id)
    toast(`已新增社區「${saved.name}」`)
  } catch (e) {
    newErrors.slug = e.message || '新增失敗，請再試一次'
  } finally {
    creating.value = false
  }
}

/* ---------- Banner：共用（所有社區）＋本社區專屬，新增刪除立即生效 ---------- */
const banners = ref([])
fetchBanners()
  .then((b) => (banners.value = b))
  .catch(() => toast('Banner 載入失敗'))
const sharedBanners = computed(() => banners.value.filter((b) => !b.community_id))
const ownBanners = computed(() => banners.value.filter((b) => store.current && b.community_id === store.current.id))

const sheetOpen = ref(false)
const bannerTarget = ref(null) // null＝共用；社區 id＝該社區專屬
const bannerForm = reactive({ image_url: '', title: '', subtitle: '', alt: '' })
const bannerError = ref('')

function openBanner(target) {
  bannerTarget.value = target
  Object.assign(bannerForm, { image_url: '', title: '', subtitle: '', alt: '' })
  bannerError.value = ''
  sheetOpen.value = true
}
async function addBanner() {
  if (!bannerForm.image_url) return (bannerError.value = '請上傳 Banner 圖片')
  try {
    const b = await saveBanner({ ...bannerForm, alt: bannerForm.alt || bannerForm.title, community_id: bannerTarget.value })
    banners.value.push(b)
    sheetOpen.value = false
    toast('Banner 已新增')
  } catch (e) {
    bannerError.value = e.message || '新增失敗'
  }
}
async function removeBanner(b) {
  if (!confirm(b.community_id ? '確定要刪除這張社區專屬 Banner 嗎？' : '這是所有社區共用的 Banner，刪除後每個社區都看不到。確定刪除？')) return
  await deleteBanner(b.id)
  banners.value = banners.value.filter((x) => x.id !== b.id)
  toast('Banner 已刪除')
}
</script>

<template>
  <section class="settings">
    <div class="title-row">
      <h2 class="page-title serif">團購設定</h2>
      <button type="button" class="btn primary" @click="openNew"><AppIcon name="plus" :size="18" /> 新增社區</button>
    </div>

    <!-- 全部社區：列出各社區，選一個來設定 -->
    <template v-if="!store.current">
      <p class="hint pick-hint">每個社區有自己的網址、Logo、開放時間、出貨日期與付款方式。選一個社區開始設定，或在最上方切換。</p>
      <ul class="comm-list">
        <li v-for="c in store.communities" :key="c.id" class="panel comm-card">
          <div class="comm-main">
            <strong>{{ c.name }}</strong>
            <a :href="siteUrl(c.slug)" target="_blank" rel="noopener" class="comm-url num">{{ siteUrl(c.slug) }}</a>
          </div>
          <span v-if="c.id === defaultId" class="chip warn">首頁預設</span>
          <span class="chip" :class="c.is_active ? 'ok' : 'muted'">{{ c.is_active ? '啟用中' : '已停用' }}</span>
          <button v-if="c.id !== defaultId && c.is_active" type="button" class="btn ghost small" @click="makeDefault(c)">設為首頁預設</button>
          <button type="button" class="btn soft" @click="store.setScope(c.id)">設定</button>
        </li>
      </ul>
    </template>

    <!-- 單一社區的設定 -->
    <template v-else>
      <div class="panel card">
        <div class="card-head">
          <h3>社區資料</h3>
          <div class="active-toggle">
            <span class="hint">{{ settings.is_active ? '啟用中' : '已停用' }}</span>
            <button type="button" role="switch" class="switch" :aria-checked="settings.is_active" aria-label="啟用這個社區" @click="(settings.is_active = !settings.is_active), touch()" />
          </div>
        </div>
        <div class="field">
          <label for="s-name">社區名稱</label>
          <input id="s-name" v-model="settings.name" class="input" :class="{ invalid: errors.name }" placeholder="例：幸福社區" @input="touch" />
          <p v-if="errors.name" class="error" role="alert">{{ errors.name }}</p>
          <p v-else class="hint">會自動帶入前台訂購表單。</p>
        </div>
        <div class="field flush">
          <label for="s-slug">網址代號</label>
          <div class="slug-row">
            <span class="slug-prefix num">{{ hostPrefix }}</span>
            <input id="s-slug" v-model="settings.slug" class="input num" :class="{ invalid: errors.slug }" placeholder="lufu" autocapitalize="off" spellcheck="false" @input="touch" />
          </div>
          <p v-if="errors.slug" class="error" role="alert">{{ errors.slug }}</p>
          <div v-else-if="store.current" class="url-actions">
            <a :href="siteUrl(store.current.slug)" target="_blank" rel="noopener" class="comm-url num">{{ siteUrl(store.current.slug) }}</a>
            <button type="button" class="btn ghost small" @click="copyUrl(store.current.slug)"><AppIcon name="copy" :size="16" /> 複製</button>
          </div>
          <p class="hint">停用後，這個社區的網址會顯示「找不到這個社區」，不能下單。</p>
          <div class="default-row">
            <template v-if="store.current?.id === defaultId">
              <span class="chip warn">首頁預設</span>
              <span class="hint">沒有代號的網址 {{ hostPrefix }} 會導到這個社區。</span>
            </template>
            <button v-else type="button" class="btn ghost small" :disabled="!store.current?.is_active" @click="makeDefault(store.current)">設為首頁預設社區</button>
          </div>
        </div>
      </div>

    <!-- 開放下單 -->
    <div class="panel card">
      <div class="card-head">
        <h3>開放下單時間</h3>
        <span class="chip" :class="orderState.tone">{{ orderState.label }}</span>
      </div>
      <div class="pause-row" :class="{ on: settings.is_paused }">
        <span>
          <strong>未開放團購</strong>
          <small>打開後不論時間都不能下單；前台照常顯示商品，但不能加入購物車。</small>
        </span>
        <button type="button" role="switch" class="switch" :aria-checked="settings.is_paused" aria-label="未開放團購" @click="(settings.is_paused = !settings.is_paused), touch()" />
      </div>
      <div class="two">
        <div class="field">
          <label for="s-open">開始</label>
          <input id="s-open" v-model="settings.order_open_at" type="datetime-local" class="input" @input="touch" />
        </div>
        <div class="field">
          <label for="s-close">截止</label>
          <input id="s-close" v-model="settings.order_close_at" type="datetime-local" class="input" @input="touch" />
        </div>
      </div>
      <p v-if="errors.window" class="error" role="alert">{{ errors.window }}</p>
      <p class="hint">時間外前台會顯示「目前未開放下單」，無法加入購物車。</p>
    </div>

    <!-- 訂購資訊格式 -->
    <div class="panel card">
      <h3>訂購資訊格式</h3>
      <div class="radio-cards forms" role="radiogroup" aria-label="訂購資訊格式">
        <label class="radio-card" :class="{ on: settings.order_form === 'unit' }">
          <input v-model="settings.order_form" type="radio" value="unit" class="sr-only" @change="touch" />
          <strong>社區取貨</strong>
          <small>填戶別，送到社區統一取貨（例如 lufu）</small>
        </label>
        <label class="radio-card" :class="{ on: settings.order_form === 'office' }">
          <input v-model="settings.order_form" type="radio" value="office" class="sr-only" @change="touch" />
          <strong>辦公室</strong>
          <small>填訂購人（必填），可選希望幾點前送達，送到公司</small>
        </label>
        <label class="radio-card" :class="{ on: settings.order_form === 'delivery' }">
          <input v-model="settings.order_form" type="radio" value="delivery" class="sr-only" @change="touch" />
          <strong>宅配到府</strong>
          <small>填訂購人姓名、電話、地址，可填不同收件人；依地址計算運費</small>
        </label>
      </div>
      <p class="hint">每種格式都有選填的「備註」欄。</p>

      <template v-if="settings.order_form === 'unit'">
        <div class="sub-box">
          <p class="sub-head"><strong>子社區</strong><small>多個社區共用這個團購時使用</small></p>
          <ul v-if="settings.sub_communities.length" class="subs">
            <li v-for="(n, i) in settings.sub_communities" :key="i">
              <label :for="`sub-${i}`" class="sr-only">子社區 {{ i + 1 }} 名稱</label>
              <input :id="`sub-${i}`" v-model="settings.sub_communities[i]" class="input" :class="{ invalid: errors.subs && !n.trim() }" placeholder="例 陸府森山" maxlength="20" @input="touch" />
              <button type="button" class="icon-mini" :disabled="i === 0" :aria-label="`${n || '子社區'} 往上移`" @click="moveSub(i, -1)"><AppIcon name="chevron-down" :size="16" class="up" /></button>
              <button type="button" class="icon-mini" :disabled="i === settings.sub_communities.length - 1" :aria-label="`${n || '子社區'} 往下移`" @click="moveSub(i, 1)"><AppIcon name="chevron-down" :size="16" /></button>
              <button type="button" class="icon-mini del" :aria-label="`移除 ${n || '子社區'}`" @click="removeSub(i)"><AppIcon name="x" :size="16" /></button>
            </li>
          </ul>
          <button type="button" class="btn soft" @click="addSub"><AppIcon name="plus" :size="18" /> 新增子社區</button>
          <p v-if="errors.subs" class="error" role="alert">{{ errors.subs }}</p>
          <p class="hint">
            有設定子社區時，前台結帳會出現「社區名稱」下拉選單（只列這裡的名稱），客人必填。沒有設定就不顯示。改名不會影響已成立的訂單。
          </p>
        </div>
      </template>

      <div v-if="settings.order_form !== 'delivery'" class="pause-row ship-row">
        <span>
          <strong>可寄給其他收件人</strong>
          <small>打開後，結帳時客人可以改成宅配到別的地址。運費加進訂單，由訂購人照原本的方式付款。</small>
        </span>
        <button type="button" role="switch" class="switch" :aria-checked="settings.allow_ship" aria-label="可寄給其他收件人" @click="(settings.allow_ship = !settings.allow_ship), touch()" />
      </div>

      <template v-if="shipOn">
        <div class="field fee-field">
          <label for="s-fee">宅配費（免運地區以外）</label>
          <div class="fee-input">
            <span>NT$</span>
            <input id="s-fee" v-model="settings.shipping_fee" class="input num" :class="{ invalid: errors.fee }" type="number" inputmode="numeric" min="0" step="1" @input="touch" />
          </div>
          <p v-if="errors.fee" class="error" role="alert">{{ errors.fee }}</p>
        </div>
        <div class="field flush">
          <span class="label">免運地區</span>
          <ul v-if="zoneList.length" class="zone-chips">
            <li v-for="z in zoneList" :key="z.city + z.district" class="date-chip">
              <span>{{ z.city }}{{ z.district }}</span>
              <button type="button" :aria-label="`移除 ${z.city}${z.district}`" @click="toggleZone(z.city, z.district)"><AppIcon name="x" :size="16" /></button>
            </li>
          </ul>
          <p v-else class="hint">目前沒有免運地區，所有地址都收宅配費。</p>
          <div class="zone-pick">
            <label for="s-zone-city" class="sr-only">選擇縣市</label>
            <select id="s-zone-city" v-model="zoneCity" class="input">
              <option v-for="c in TW_CITIES" :key="c" :value="c">{{ c }}</option>
            </select>
            <button type="button" class="btn ghost small" @click="setCityAll(true)">整個縣市免運</button>
            <button type="button" class="btn ghost small" @click="setCityAll(false)">清除這個縣市</button>
          </div>
          <div class="zone-grid">
            <label v-for="d in zoneDistricts" :key="d" class="zone-opt" :class="{ on: isFree(zoneCity, d) }">
              <input type="checkbox" :checked="isFree(zoneCity, d)" @change="toggleZone(zoneCity, d)" />
              <span>{{ d }}</span>
            </label>
          </div>
          <p class="hint">依收件地址的縣市＋區判斷是否免運。</p>
        </div>
      </template>
    </div>

    <!-- 出貨日期 -->
    <div class="panel card">
      <h3>出貨日期</h3>
      <div class="radio-cards date-mode" role="radiogroup" aria-label="出貨日期方式">
        <label class="radio-card" :class="{ on: settings.date_mode === 'fixed' }">
          <input v-model="settings.date_mode" type="radio" value="fixed" class="sr-only" @change="touch" />
          <strong>限定日期</strong>
          <small>客人從下面設定的日期選</small>
        </label>
        <label class="radio-card" :class="{ on: settings.date_mode === 'open' }">
          <input v-model="settings.date_mode" type="radio" value="open" class="sr-only" @change="touch" />
          <strong>不限日期</strong>
          <small>客人在日曆上自己選</small>
        </label>
      </div>
      <div v-if="settings.date_mode === 'open'" class="field flush open-range">
        <span class="label">可選範圍</span>
        <div class="range-row">
          <input v-model="settings.open_date_from" class="input num" type="number" min="0" max="60" aria-label="最早幾天後" @input="touch" />
          <span>天後 ～</span>
          <input v-model="settings.open_date_to" class="input num" type="number" min="0" max="120" aria-label="最晚幾天內" @input="touch" />
          <span>天內</span>
        </div>
        <p v-if="errors.openRange" class="error" role="alert">{{ errors.openRange }}</p>
        <p v-else class="hint">例如 1～10：客人可以選明天到 10 天後的任何一天。</p>
      </div>
    </div>
    <div v-if="settings.date_mode === 'fixed'" class="panel card">
      <h3>可選的出貨日期</h3>
      <ul class="dates">
        <li v-for="d in settings.delivery_dates" :key="d" class="date-chip" :class="{ past: d < today }">
          <span class="num">{{ fmtDate(d) }}</span>
          <button type="button" :aria-label="`移除 ${fmtDate(d)}`" @click="removeDate(d)"><AppIcon name="x" :size="16" /></button>
        </li>
        <li v-if="!settings.delivery_dates.length" class="hint">尚未設定出貨日期</li>
      </ul>
      <div class="add-date">
        <label for="s-date" class="sr-only">新增出貨日期</label>
        <input id="s-date" v-model="newDate" type="date" class="input" :min="today" />
        <button type="button" class="btn soft" :disabled="!newDate" @click="addDate"><AppIcon name="plus" :size="18" /> 加入</button>
      </div>
      <p v-if="errors.dates" class="error" role="alert">{{ errors.dates }}</p>
      <p class="hint">前台只會顯示今天以後的日期讓客戶選擇。</p>
    </div>

    <!-- 付款方式 -->
    <div class="panel card">
      <h3>付款方式</h3>
      <div v-for="d in PAYMENT_DEFAULTS" :key="d.id" class="pay-row">
        <div class="pay-name">
          <label :for="`pay-${d.id}`" class="sr-only">{{ d.label }} 顯示名稱</label>
          <input
            :id="`pay-${d.id}`"
            v-model="settings.payment_methods[d.id].label"
            class="input"
            :class="{ invalid: errors['pay_' + d.id], off: !settings.payment_methods[d.id].enabled }"
            :placeholder="d.label"
            maxlength="20"
            @input="touch"
          />
          <p class="hint">{{ d.hint }}</p>
          <p v-if="errors['pay_' + d.id]" class="error" role="alert">{{ errors['pay_' + d.id] }}</p>
        </div>
        <button
          type="button"
          role="switch"
          class="switch"
          :aria-checked="settings.payment_methods[d.id].enabled"
          :aria-label="`開啟 ${settings.payment_methods[d.id].label || d.label}`"
          @click="(settings.payment_methods[d.id].enabled = !settings.payment_methods[d.id].enabled), touch()"
        />
      </div>
      <p v-if="errors.payment" class="error" role="alert">{{ errors.payment }}</p>
      <p class="hint">名稱會顯示在前台結帳頁。已成立的訂單保留下單當時的名稱。</p>
    </div>

    <!-- Logo -->
    <div class="panel card">
      <h3>社區 Logo</h3>
      <div class="logo-box">
        <ImageUpload id="s-logo" v-model="settings.logo_url" :spec="MEDIA.logo" mode="contain" folder="brand" label="上傳 Logo" @update:model-value="touch" />
      </div>
      <button v-if="settings.logo_url" type="button" class="btn ghost small" @click="(settings.logo_url = ''), touch()">移除 Logo，改用文字</button>
    </div>


      <!-- 分享預覽（LINE / FB） -->
      <div class="panel card">
        <h3>分享預覽</h3>
        <p class="hint">把社區網址貼到 LINE、Facebook 時顯示的縮圖與文字。</p>
        <div class="field">
          <span class="label">分享圖</span>
          <ImageUpload id="s-share" v-model="settings.share_image_url" :spec="MEDIA.share" mode="pad" folder="share" label="上傳分享圖" @update:model-value="touch" />
          <button v-if="settings.share_image_url" type="button" class="btn ghost small" @click="(settings.share_image_url = ''), touch()">移除分享圖</button>
        </div>
        <div class="field flush">
          <label for="s-tagline">副標（一句介紹）</label>
          <input id="s-tagline" v-model="settings.tagline" class="input" maxlength="60" placeholder="例：產地直送的當季水果，社區一起團購" @input="touch" />
        </div>
        <div class="og-preview" aria-hidden="true">
          <img v-if="settings.share_image_url || settings.logo_url" :src="settings.share_image_url || settings.logo_url" alt="" :class="{ logo: !settings.share_image_url }" />
          <div class="og-text">
            <strong>{{ settings.name || '社區名稱' }}｜Fresh Fruit 社區團購</strong>
            <small>{{ settings.tagline || '產地直送的當季水果，社區一起團購' }}</small>
            <small class="og-url">{{ hostPrefix }}{{ settings.slug }}</small>
          </div>
        </div>
        <p class="hint">沒有分享圖時會用 Logo。LINE 會快取預覽，已傳出的連結可能要一段時間才會更新。</p>
      </div>

      <!-- 社區簡介與訂單查詢 -->
      <div class="panel card">
        <div class="card-head">
          <h3>社區簡介</h3>
          <button type="button" role="switch" class="switch" :aria-checked="settings.show_intro" aria-label="顯示社區簡介" @click="(settings.show_intro = !settings.show_intro), touch()" />
        </div>
        <p class="hint">開啟後，前台右上角會出現「簡介」按鈕，點開顯示介紹與聯絡方式。</p>
        <template v-if="settings.show_intro">
          <div class="field">
            <label for="s-intro">社區介紹</label>
            <textarea id="s-intro" v-model="settings.intro" class="input textarea" :class="{ invalid: errors.intro }" rows="4" maxlength="500" placeholder="例：我們是陸府森山的水果團購，每週三、六送貨到管理室。" @input="touch" />
            <p v-if="errors.intro" class="error" role="alert">{{ errors.intro }}</p>
          </div>
          <div class="two">
            <div class="field">
              <label for="s-cphone">聯絡電話（選填）</label>
              <input id="s-cphone" v-model="settings.contact_phone" class="input num" type="tel" maxlength="20" placeholder="0912345678" @input="touch" />
            </div>
            <div class="field">
              <label for="s-cline">LINE ID（選填）</label>
              <input id="s-cline" v-model="settings.contact_line" class="input" maxlength="40" placeholder="@freshfruit" @input="touch" />
            </div>
          </div>
        </template>
        <div class="card-head lookup-head">
          <h3>訂單查詢</h3>
          <button type="button" role="switch" class="switch" :aria-checked="settings.enable_lookup" aria-label="開放訂單查詢" @click="(settings.enable_lookup = !settings.enable_lookup), touch()" />
        </div>
        <p class="hint">
          開啟後，前台右上角會出現「訂單查詢」按鈕。客人輸入訂單編號＋{{ settings.order_form === 'unit' ? '戶別' : '訂購人姓名' }}就能查進度；電話、地址會部分遮蔽。
        </p>
      </div>

      <div class="panel card">
        <div class="card-head">
          <h3>本社區專屬 Banner</h3>
          <button type="button" class="btn soft" @click="openBanner(store.current.id)"><AppIcon name="plus" :size="18" /> 新增</button>
        </div>
      <ul v-if="ownBanners.length" class="banners">
        <li v-for="b in ownBanners" :key="b.id">
          <img :src="b.image_url" :alt="b.alt || ''" />
          <span class="b-text">
            <strong>{{ b.title || '（無標題，只顯示圖片）' }}</strong>
            <small v-if="b.subtitle">{{ b.subtitle }}</small>
          </span>
          <button type="button" class="icon-del" :aria-label="`刪除 ${b.title || 'Banner'}`" @click="removeBanner(b)"><AppIcon name="trash" :size="18" /></button>
        </li>
      </ul>
        <p v-else class="hint">沒有專屬 Banner，前台只顯示共用 Banner。</p>
      </div>

      <div class="save-bar">
        <span class="hint">{{ dirty ? '有尚未儲存的變更' : '所有設定已儲存' }}</span>
        <button type="button" class="btn primary" :disabled="saving || !dirty" @click="save">{{ saving ? '儲存中…' : '儲存設定' }}</button>
      </div>
    </template>

    <!-- 共用 Banner（所有社區） -->
    <div class="panel card shared-banner">
      <div class="card-head">
        <h3>共用 Banner <small>（所有社區都會顯示）</small></h3>
        <button type="button" class="btn soft" @click="openBanner(null)"><AppIcon name="plus" :size="18" /> 新增</button>
      </div>
      <ul v-if="sharedBanners.length" class="banners">
        <li v-for="b in sharedBanners" :key="b.id">
          <img :src="b.image_url" :alt="b.alt || ''" />
          <span class="b-text">
            <strong>{{ b.title || '（無標題，只顯示圖片）' }}</strong>
            <small v-if="b.subtitle">{{ b.subtitle }}</small>
          </span>
          <button type="button" class="icon-del" :aria-label="`刪除 ${b.title || 'Banner'}`" @click="removeBanner(b)"><AppIcon name="trash" :size="18" /></button>
        </li>
      </ul>
      <p v-else class="hint">尚未上傳共用 Banner。</p>
      <p class="hint">Banner 新增、刪除會立即生效；前台先顯示共用的，再顯示社區專屬的。</p>
    </div>

    <PrinterPanel />

    <ErrorLogPanel />

    <BottomSheet :open="sheetOpen" :title="bannerTarget ? '新增本社區專屬 Banner' : '新增共用 Banner'" @close="sheetOpen = false">
      <div class="field">
        <span class="label">Banner 圖片</span>
        <ImageUpload id="b-img" v-model="bannerForm.image_url" :spec="MEDIA.banner" folder="banners" label="上傳 Banner" />
        <p v-if="bannerError" class="error" role="alert">{{ bannerError }}</p>
      </div>
      <div class="field">
        <label for="b-title">標題（選填）</label>
        <input id="b-title" v-model="bannerForm.title" class="input" placeholder="圖片本身已有文字就留空" />
      </div>
      <div class="field">
        <label for="b-sub">副標（選填）</label>
        <input id="b-sub" v-model="bannerForm.subtitle" class="input" />
      </div>
      <div class="field">
        <label for="b-alt">圖片描述（給視障者的替代文字）</label>
        <input id="b-alt" v-model="bannerForm.alt" class="input" placeholder="例：冬季草莓季，產地直送" />
      </div>
      <template #footer>
        <button type="button" class="btn primary grow" @click="addBanner"><AppIcon name="upload" :size="18" /> 上傳 Banner</button>
      </template>
    </BottomSheet>

    <BottomSheet :open="newOpen" title="新增社區" @close="newOpen = false">
      <div class="field">
        <label for="n-name">社區名稱</label>
        <input id="n-name" v-model="newForm.name" class="input" :class="{ invalid: newErrors.name }" placeholder="例：幸福社區" />
        <p v-if="newErrors.name" class="error" role="alert">{{ newErrors.name }}</p>
      </div>
      <div class="field">
        <label for="n-slug">網址代號（英文）</label>
        <div class="slug-row">
          <span class="slug-prefix num">{{ hostPrefix }}</span>
          <input id="n-slug" v-model="newForm.slug" class="input num" :class="{ invalid: newErrors.slug }" placeholder="happy" autocapitalize="off" spellcheck="false" />
        </div>
        <p v-if="newErrors.slug" class="error" role="alert">{{ newErrors.slug }}</p>
        <p v-else class="hint">小寫英文、數字和 -，例如 happy、lufu-2。之後可以修改，但舊網址會失效。</p>
      </div>
      <div class="field">
        <label for="n-copy">從哪個社區複製設定</label>
        <select id="n-copy" v-model="newForm.copy_from" class="input">
          <option v-for="c in store.communities" :key="c.id" :value="c.id">{{ c.name }}</option>
          <option value="">不複製（全部重新設定）</option>
        </select>
        <p class="hint">會複製開放時間、出貨日期、付款方式、Logo，以及每個商品的顯示、價格、數量（已售從 0 開始）。不複製時，商品預設都不顯示。</p>
      </div>
      <template #footer>
        <button type="button" class="btn primary grow" :disabled="creating" @click="createCommunity">{{ creating ? '建立中…' : '建立社區' }}</button>
      </template>
    </BottomSheet>
  </section>
</template>

<style scoped>
.title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.title-row .page-title {
  margin: 12px 0 2px;
}
.pick-hint {
  margin: 0;
}
.pause-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin: 0 0 14px;
  padding: 12px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  border: 1px solid var(--line);
}
.pause-row.on {
  background: var(--warn-bg);
  border-color: transparent;
}
.ship-row {
  margin: 14px 0 0;
}
.pause-row span {
  display: grid;
  gap: 2px;
}
.pause-row small {
  color: var(--muted);
  font-size: 0.8rem;
}
.radio-cards {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-bottom: 8px;
}
.radio-cards.forms {
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
}
.radio-card {
  display: grid;
  gap: 4px;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  cursor: pointer;
  transition:
    border-color 160ms,
    box-shadow 160ms;
}
.radio-card small {
  color: var(--muted);
  font-size: 0.8rem;
  line-height: 1.4;
}
.radio-card.on {
  border-color: var(--primary);
  box-shadow: 0 0 0 1px var(--primary);
  background: rgba(228, 213, 192, 0.35);
}
.radio-card:has(input:focus-visible) {
  outline: 3px solid rgba(166, 95, 70, 0.5);
  outline-offset: 2px;
}
.date-mode {
  margin-bottom: 4px;
}
.open-range {
  margin-top: 10px;
}
.range-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.range-row .input {
  width: 76px;
}
.fee-field {
  margin-top: 12px;
}
.fee-input {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fee-input .input {
  max-width: 140px;
}
.zone-chips {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 10px;
  padding: 0;
}
.zone-pick {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.zone-pick .input {
  width: auto;
  min-width: 120px;
}
.zone-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}
.zone-opt {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: 10px;
  font-size: 0.88rem;
  cursor: pointer;
}
.zone-opt.on {
  border-color: var(--sand-3);
  background: var(--sand-2);
  font-weight: 700;
}
.zone-opt input {
  accent-color: var(--primary);
}
.og-preview {
  display: grid;
  grid-template-columns: 1fr 72px;
  gap: 10px;
  align-items: center;
  margin: 12px 0 8px;
  padding: 10px;
  border-radius: 14px;
  background: #c8f0a0;
}
.og-preview img {
  order: 2;
  width: 72px;
  aspect-ratio: 1;
  border-radius: 8px;
  object-fit: cover;
  background: #fff;
}
.og-preview img.logo {
  object-fit: contain;
  padding: 4px;
}
.og-text {
  display: grid;
  min-width: 0;
  color: #1f1f1f;
}
.og-text strong {
  font-size: 0.85rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.og-text small {
  font-size: 0.75rem;
  color: #555;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.og-url {
  color: #2a6fdb !important;
}
.textarea {
  min-height: 96px;
  padding: 10px 14px;
  line-height: 1.5;
  resize: vertical;
}
.lookup-head {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.default-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.comm-card {
  flex-wrap: wrap;
}
.comm-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
}
.comm-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
}
.comm-main {
  flex: 1;
  display: grid;
  min-width: 0;
}
.comm-url {
  font-size: 0.85rem;
  color: var(--primary-ink);
  word-break: break-all;
}
.active-toggle {
  display: flex;
  align-items: center;
  gap: 8px;
}
.slug-row {
  display: flex;
  align-items: center;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  overflow: hidden;
}
.slug-row .input {
  border: 0;
  box-shadow: none;
  padding-left: 2px;
}
.slug-row .input:focus {
  box-shadow: none;
}
.slug-row:focus-within {
  border-color: var(--sand-3);
  box-shadow: var(--ring);
}
.slug-prefix {
  flex: none;
  max-width: 55%;
  padding-left: 14px;
  color: var(--muted);
  font-size: 0.85rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.url-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.shared-banner h3 small {
  font-weight: 400;
  font-size: 0.8rem;
  color: var(--muted);
}
@media (min-width: 900px) {
  .title-row,
  .pick-hint,
  .comm-list,
  .shared-banner {
    grid-column: 1 / -1;
  }
}
.page-title {
  margin: 12px 0 14px;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.settings {
  display: grid;
  gap: 12px;
}
@media (min-width: 900px) {
  .settings {
    grid-template-columns: 1fr 1fr;
    align-items: start;
  }
  .page-title,
  .save-bar {
    grid-column: 1 / -1;
  }
}
.card {
  padding: 16px;
}
.card h3 {
  margin: 0 0 12px;
  font-size: 1.05rem;
}
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}
.card-head h3 {
  margin: 0;
}
.field.flush {
  margin: 0;
}
.field.flush h3 {
  margin: 0 0 4px;
}
.two {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0 12px;
}
@media (min-width: 480px) {
  .two {
    grid-template-columns: 1fr 1fr;
  }
}
.dates {
  list-style: none;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 12px;
  padding: 0;
}
.date-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding-left: 12px;
  border-radius: var(--radius-pill);
  background: var(--sand-2);
  font-size: 0.92rem;
  font-weight: 500;
}
.date-chip.past {
  opacity: 0.5;
  text-decoration: line-through;
}
.date-chip button {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: var(--ink-soft);
}
.add-date {
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
}
.pay-row {
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 10px 0;
}
.pay-row + .pay-row {
  border-top: 1px solid var(--line);
}
.pay-name {
  flex: 1;
  display: grid;
  gap: 4px;
}
.pay-row .switch {
  margin-top: 10px;
}
.pay-name .input.off {
  color: var(--muted);
  background: var(--sand-1);
}
.logo-box :deep(.drop) {
  max-width: 320px;
}
.small {
  min-height: 36px;
  margin-top: 8px;
  font-size: 0.85rem;
}
.banners {
  list-style: none;
  display: grid;
  gap: 10px;
  margin: 0 0 10px;
  padding: 0;
}
.banners li {
  display: flex;
  align-items: center;
  gap: 12px;
}
.banners img {
  flex: none;
  width: 112px;
  aspect-ratio: 2 / 1;
  border-radius: 10px;
  object-fit: cover;
}
.b-text {
  flex: 1;
  display: grid;
  min-width: 0;
}
.b-text small {
  color: var(--muted);
  font-size: 0.82rem;
}
.icon-del {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--danger);
}
.save-bar {
  position: sticky;
  bottom: calc(76px + var(--safe-bottom));
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 10px 10px 16px;
  border-radius: var(--radius-pill);
  background: rgba(252, 249, 243, 0.95);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-card);
  backdrop-filter: blur(10px);
}
@media (min-width: 900px) {
  .save-bar {
    bottom: 16px;
  }
}
.grow {
  flex: 1;
}
.sub-box {
  margin-top: 14px;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.sub-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0 0 8px;
}
.sub-head small {
  color: var(--muted);
  font-size: 0.8rem;
}
.subs {
  list-style: none;
  margin: 0 0 10px;
  padding: 0;
  display: grid;
  gap: 8px;
}
.subs li {
  display: flex;
  align-items: center;
  gap: 4px;
}
.subs .input {
  flex: 1;
  min-width: 0;
}
.icon-mini {
  display: grid;
  place-items: center;
  width: 36px;
  height: 40px;
  flex: none;
  border-radius: 10px;
  color: var(--ink-soft);
}
.icon-mini:disabled {
  opacity: 0.3;
}
.icon-mini.del {
  color: var(--danger);
}
.icon-mini .up {
  rotate: 180deg;
}
</style>
