<script setup>
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { fetchCategories, lookupOrder } from '../services/api'
import { STATUS } from '../stores/admin'
import { useBase } from '../composables/useBase'
import { useSiteStore } from '../stores/site'
import { MEDIA } from '../config/media'
import { decodeCart } from '../utils/shareCart'
import { FEATURES } from '../config/features'
import { money } from '../utils/format'
import { slotLabel } from '../utils/shipping'
import ProductCard from '../components/ProductCard.vue'
import { readTaste } from '../utils/taste'
import BannerCarousel from '../components/BannerCarousel.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const route = useRoute()
const router = useRouter()

const base = useBase()
const site = useSiteStore()
// 商品、Banner、設定都來自目前社區（網址代號）
const products = computed(() => site.products)
const banners = computed(() => site.banners)
const allCategories = ref([])
const catsReady = ref(false)
// 等分類也載入才顯示商品，避免不放在「全部」的商品先閃一下
const loading = computed(() => site.loading || !catsReady.value)
const error = computed(() => site.error)
const active = ref('all')
const keyword = ref('')
const logoFailed = ref(false)
const logoUrl = computed(() => (logoFailed.value ? '' : site.community?.logo_url || ''))
const closed = computed(() => site.orderState !== 'open')

// 分類：只顯示「有上架商品」的分類
const categories = computed(() => {
  const used = new Set(products.value.map((p) => p.category))
  return [{ id: 'all', name: '全部' }, ...allCategories.value.filter((c) => used.has(c.id))]
})
// 目前選的分類若已沒有商品，回到「全部」
watch(categories, (list) => {
  if (!list.some((c) => c.id === active.value)) active.value = 'all'
})

// 搜尋：名稱或規格「包含」關鍵字即符合，不分大小寫
const norm = (s) => (s || '').toLowerCase().replace(/\s+/g, '')
// 「全部」時：後台選的人氣商品（1～6 樣）排最前，接著是這支手機買過／加過購物車的，最後照原本順序
// 喜好只在進入頁面時讀一次，避免一邊加購物車一邊跳位置
const taste = ref({})
watch(
  () => String(route.params.slug || ''),
  (slug) => (taste.value = readTaste(slug)),
  { immediate: true },
)
// 從購物車、完成頁回來時更新（KeepAlive 不會重新建立頁面）
onActivated(() => (taste.value = readTaste(String(route.params.slug || ''))))
// 不放在「全部」的分類（例如禮盒專區）：點該分類或用搜尋才看得到
// 如果這個社區只賣這些分類，就照常顯示，不讓「全部」變成空的
const hiddenCats = computed(() => {
  const ids = new Set(allCategories.value.filter((c) => c.show_in_all === false).map((c) => c.id))
  return products.value.some((p) => !ids.has(p.category)) ? ids : new Set()
})
const visible = computed(() => {
  const q = norm(keyword.value)
  const list = products.value.filter(
    (p) =>
      (active.value === 'all' ? q || !hiddenCats.value.has(p.category) : p.category === active.value) &&
      (!q || norm(p.name).includes(q) || norm(p.spec).includes(q)),
  )
  if (active.value !== 'all') return list
  const t = taste.value
  const order = new Map(list.map((p, i) => [p.id, i]))
  return list.slice().sort((a, b) => {
    const fa = a.featured_rank ?? 99
    const fb = b.featured_rank ?? 99
    if (fa !== fb) return fa - fb
    if (fa === 99 && (t[b.id] || 0) !== (t[a.id] || 0)) return (t[b.id] || 0) - (t[a.id] || 0)
    return order.get(a.id) - order.get(b.id)
  })
})

async function load(force = false) {
  const [c] = await Promise.all([fetchCategories().catch(() => []), site.load(String(route.params.slug), force)])
  allCategories.value = c
  catsReady.value = true
  if (site.community) {
    applyQuery()
    cart.sync(site.products)
    readSharedCart()
  }
}
onMounted(() => load(true))
// 同一個分頁換社區網址時重新載入
watch(
  () => route.params.slug,
  (s, old) => {
    if (s && s !== old && route.name === 'shop') load(true)
  },
)


// 家人分享的購物車連結 ?cart=...：先列出內容，確認後才加入
const shared = ref(null)
function readSharedCart() {
  if (!FEATURES.shareCart) return
  const code = route.query.cart
  if (typeof code !== 'string' || !products.value.length) return
  const byId = new Map(products.value.map((p) => [String(p.id), p]))
  const items = decodeCart(code)
    .map((x) => ({ product: byId.get(x.id), qty: x.qty }))
    .filter((x) => x.product)
  const missing = decodeCart(code).length - items.length
  shared.value = { items, missing }
  router.replace({ query: { ...route.query, cart: undefined } })
}
watch(() => route.query.cart, readSharedCart)
function acceptShared() {
  for (const x of shared.value.items) cart.addQty(x.product, x.qty)
  shared.value = null
}

// 網址可帶 ?q=關鍵字 或 ?cat=分類代號（例如分享特定分類的連結）
function applyQuery() {
  if (route.name !== 'shop') return
  const q = route.query
  if (typeof q.q === 'string') keyword.value = q.q
  if (typeof q.cat === 'string' && categories.value.some((c) => c.id === q.cat)) active.value = q.cat
}
watch(() => route.query, applyQuery)

function clearSearch() {
  keyword.value = ''
  if (route.query.q) router.replace({ query: { ...route.query, q: undefined } })
}

/* ---------- 右上角：社區簡介、訂單查詢（後台有開啟才顯示） ---------- */
const showIntro = computed(() => !!site.community?.show_intro)
const showLookup = computed(() => !!site.community?.enable_lookup)
const panel = ref('') // '' | 'intro' | 'lookup'
const idPrefix = computed(() => {
  const p = (site.community?.slug || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toLowerCase()
  return p.length < 2 ? 'ff' : p
})
const lookupKeyLabel = computed(() => (['delivery', 'office'].includes(site.community?.order_form) ? '訂購人姓名' : '戶別'))
const lk = reactive({ id: '', key: '', busy: false, error: '', result: null })
function openPanel(p) {
  panel.value = p
  if (p === 'lookup') Object.assign(lk, { error: '', result: null })
}
async function doLookup() {
  lk.error = ''
  lk.result = null
  if (!lk.id.trim() || !lk.key.trim()) {
    lk.error = `請輸入訂單編號與${lookupKeyLabel.value}`
    return
  }
  lk.busy = true
  try {
    const r = await lookupOrder(String(route.params.slug), lk.id, lk.key)
    if (r) lk.result = r
    else lk.error = `查不到這筆訂單，請確認訂單編號與${lookupKeyLabel.value}是否正確`
  } catch {
    lk.error = '查詢失敗，請稍後再試'
  } finally {
    lk.busy = false
  }
}
// 給客人看的狀態：已確認的訂單顯示「配送中」（橘色）
const statusText = (s) => ({ cancelled: '已取消', confirmed: '配送中' })[s] || STATUS[s]?.label || s
const statusTone = (s) => (s === 'cancelled' ? 'muted' : s === 'shipped' ? 'done' : s === 'confirmed' ? 'ship' : 'warn')
const weekdayZh = ['日', '一', '二', '三', '四', '五', '六']
const fmtDate = (iso) => {
  if (!iso) return ''
  const d = new Date(String(iso).slice(0, 10) + 'T00:00')
  return `${d.getMonth() + 1}/${d.getDate()}（${weekdayZh[d.getDay()]}）`
}

// 加入購物車時底部按鈕輕彈一下
const bump = ref(false)
watch(
  () => cart.count,
  (n, o) => {
    if (n > o) {
      bump.value = false
      requestAnimationFrame(() => (bump.value = true))
    }
  },
)
</script>

<template>
  <div>
    <div class="scroll">
      <header class="top">
        <!-- Logo 由後台上傳（600×120 px，見 src/config/media.js）；未上傳時顯示文字 -->
        <h1 class="brand">
          <img
            v-if="logoUrl"
            :src="logoUrl"
            alt="FreshFruit"
            class="logo"
            :width="MEDIA.logo.width"
            :height="MEDIA.logo.height"
            @error="logoFailed = true"
          />
          <span v-else class="serif">Fresh<em>Fruit</em></span>
        </h1>
        <!-- 有開啟簡介或訂單查詢時顯示這兩個圖示；否則維持購物車 -->
        <div v-if="showIntro || showLookup" class="top-icons">
          <button v-if="showIntro" type="button" class="cart-btn" aria-label="社區簡介" @click="openPanel('intro')">
            <AppIcon name="info" :size="27" />
          </button>
          <button v-if="showLookup" type="button" class="cart-btn" aria-label="訂單查詢" @click="openPanel('lookup')">
            <AppIcon name="receipt" :size="26" />
          </button>
        </div>
        <button v-else type="button" class="cart-btn" :aria-label="`購物車，${cart.count} 件`" @click="router.push(`${base}/cart`)">
          <AppIcon name="bag" :size="28" />
          <Transition name="pop">
            <span v-if="cart.count" :key="cart.count" class="badge num">{{ cart.count }}</span>
          </Transition>
        </button>
      </header>

      <form class="search" role="search" @submit.prevent>
        <AppIcon name="search" :size="20" class="search-icon" />
        <label for="q" class="sr-only">搜尋商品</label>
        <input
          id="q"
          v-model="keyword"
          type="search"
          placeholder="搜尋水果名稱，例如：草莓"
          autocomplete="off"
          enterkeyhint="search"
        />
        <button v-if="keyword" type="button" class="clear" aria-label="清除搜尋" @click="clearSearch">
          <AppIcon name="x" :size="18" />
        </button>
      </form>

      <p v-if="closed" class="closed" role="status">
        <AppIcon name="clock" :size="20" />
        <span>{{ { paused: '本期團購尚未開放，敬請期待', before: '團購尚未開放，敬請期待', after: '本期團購已截止，下期再見' }[site.orderState] }}</span>
      </p>

      <BannerCarousel v-if="banners.length && !keyword" :banners="banners" class="banner" />

      <header v-if="!keyword" class="section-head">
        <h2 class="serif">
          <span class="rule" aria-hidden="true" />
          <span class="zh">本期精選</span>
          <span class="rule" aria-hidden="true" />
        </h2>
        <p class="en serif" lang="en">Seasonal Selection</p>
      </header>

      <nav class="chips" aria-label="商品分類">
        <button
          v-for="c in categories"
          :key="c.id"
          type="button"
          class="chip"
          :class="{ on: active === c.id }"
          :aria-pressed="active === c.id"
          @click="active = c.id"
        >
          {{ c.name }}
        </button>
      </nav>

      <p v-if="keyword && !loading" class="result-hint" aria-live="polite">
        「{{ keyword }}」共 {{ visible.length }} 項商品
      </p>

      <div v-if="site.notFound" class="state" role="alert">
        <p>找不到這個社區，請確認網址是否正確。</p>
      </div>

      <p v-else-if="error" class="state" role="alert">
        {{ error }}
        <button type="button" class="retry" @click="load(true)">重新載入</button>
      </p>

      <ul v-else-if="loading" class="grid" aria-busy="true" aria-label="商品載入中">
        <li v-for="n in 6" :key="n" class="skeleton" />
      </ul>

      <TransitionGroup v-else tag="ul" name="card" class="grid" aria-label="商品列表">
        <li v-for="(p, i) in visible" :key="p.id" :style="{ '--i': i }">
          <ProductCard :product="p" :closed="closed" />
        </li>
      </TransitionGroup>

      <div v-if="!loading && !error && visible.length === 0" class="state">
        <p>{{ keyword ? `找不到包含「${keyword}」的商品` : '這個分類目前沒有商品' }}</p>
        <button v-if="keyword" type="button" class="retry" @click="clearSearch">清除搜尋</button>
      </div>
    </div>

    <!-- 社區簡介 -->
    <Transition name="fade-up">
      <div v-if="panel === 'intro'" class="share-sheet" @click.self="panel = ''" @keydown.esc="panel = ''">
        <div class="share-card info-card" role="dialog" aria-modal="true" aria-labelledby="intro-title">
          <button type="button" class="sheet-close" aria-label="關閉" @click="panel = ''"><AppIcon name="x" :size="22" /></button>
          <img v-if="site.community?.logo_url" :src="site.community.logo_url" alt="" class="intro-logo" />
          <h2 id="intro-title" class="sr-only">社區簡介</h2>
          <p class="intro-text">{{ site.community?.intro }}</p>
          <div v-if="site.community?.contact_phone || site.community?.contact_line" class="contact">
            <a v-if="site.community?.contact_phone" :href="`tel:${site.community.contact_phone}`" class="contact-item">
              <AppIcon name="phone" :size="18" /> <span class="num">{{ site.community.contact_phone }}</span>
            </a>
            <span v-if="site.community?.contact_line" class="contact-item">
              <AppIcon name="chat" :size="18" /> LINE：{{ site.community.contact_line }}
            </span>
          </div>
        </div>
      </div>
    </Transition>

    <!-- 訂單查詢 -->
    <Transition name="fade-up">
      <div v-if="panel === 'lookup'" class="share-sheet" @click.self="panel = ''" @keydown.esc="panel = ''">
        <div class="share-card info-card" role="dialog" aria-modal="true" aria-labelledby="lookup-title">
          <button type="button" class="sheet-close" aria-label="關閉" @click="panel = ''"><AppIcon name="x" :size="22" /></button>
          <h2 id="lookup-title" class="serif">訂單查詢</h2>
          <form class="lookup-form" novalidate @submit.prevent="doLookup">
            <label for="lk-id" class="lk-label">訂單編號</label>
            <input id="lk-id" v-model="lk.id" class="lk-input num" :placeholder="`例 ${idPrefix}001123`" autocapitalize="none" autocomplete="off" />
            <label for="lk-key" class="lk-label">{{ lookupKeyLabel }}</label>
            <input id="lk-key" v-model="lk.key" class="lk-input" :placeholder="lookupKeyLabel === '戶別' ? '例 A8 或 A8-2' : '下單時填的姓名'" autocomplete="off" />
            <p v-if="lk.error" class="lk-error" role="alert">{{ lk.error }}</p>
            <button type="submit" class="btn-primary lk-btn" :disabled="lk.busy">{{ lk.busy ? '查詢中…' : '查詢' }}</button>
          </form>
          <section v-if="lk.result" class="lk-result" aria-live="polite">
            <div class="lk-head">
              <strong class="num">{{ lk.result.id }}</strong>
              <span class="lk-chip" :class="statusTone(lk.result.status)">{{ statusText(lk.result.status) }}</span>
              <span class="lk-chip" :class="lk.result.payment_status === 'paid' ? 'ok' : 'warn'">{{ lk.result.payment_status === 'paid' ? '已付款' : '待付款' }}</span>
            </div>
            <dl>
              <div><dt>出貨日期</dt><dd class="num">{{ fmtDate(lk.result.delivery_date) }}</dd></div>
              <div><dt>付款方式</dt><dd>{{ lk.result.payment_label }}</dd></div>
              <div v-if="lk.result.buyer_name"><dt>訂購人</dt><dd>{{ lk.result.buyer_name }} <span class="num">{{ lk.result.buyer_phone }}</span></dd></div>
              <div v-if="lk.result.ship_area"><dt>寄送地區</dt><dd>{{ lk.result.ship_area }}</dd></div>
              <div v-if="lk.result.ship_slot"><dt>希望時段</dt><dd>{{ slotLabel(lk.result.ship_slot) }}</dd></div>
              <div v-if="!lk.result.buyer_name && lk.result.unit"><dt>戶別</dt><dd>{{ lk.result.sub_community ? `${lk.result.sub_community} ` : '' }}{{ lk.result.unit }}</dd></div>
              <div v-if="lk.result.customer_name"><dt>訂購人</dt><dd>{{ lk.result.customer_name }}</dd></div>
              <div v-if="lk.result.deliver_by"><dt>送達時間</dt><dd class="num">{{ lk.result.deliver_by }} 前</dd></div>
            </dl>
            <ul class="lk-items">
              <li v-for="i in lk.result.items" :key="i.product_id"><span>{{ i.name }} × {{ i.qty }}</span><span class="num">{{ money(i.price * i.qty) }}</span></li>
              <li v-if="lk.result.shipping_fee"><span>運費</span><span class="num">{{ money(lk.result.shipping_fee) }}</span></li>
            </ul>
            <p class="lk-total"><span>總計</span><strong class="num serif">{{ money(lk.result.total) }}</strong></p>
          </section>
        </div>
      </div>
    </Transition>

    <Transition name="fade-up">
      <div v-if="shared" class="share-sheet" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div class="share-card">
          <h2 id="share-title" class="serif">家人分享的購物車</h2>
          <ul v-if="shared.items.length" class="share-list">
            <li v-for="x in shared.items" :key="x.product.id">
              <img :src="x.product.image_url" alt="" width="48" height="48" />
              <span>{{ x.product.name }}</span>
              <strong class="num">× {{ x.qty }}</strong>
            </li>
          </ul>
          <p v-if="shared.missing" class="share-note">有 {{ shared.missing }} 項商品已下架，不會加入。</p>
          <p v-if="!shared.items.length" class="share-note">連結裡的商品都已下架了。</p>
          <div class="share-actions">
            <button type="button" class="btn-ghost" @click="shared = null">略過</button>
            <button v-if="shared.items.length" type="button" class="btn-primary" @click="acceptShared">加入我的購物車</button>
          </div>
        </div>
      </div>
    </Transition>

    <footer class="dock">
      <button
        type="button"
        class="btn-primary cart-cta"
        :class="{ bump }"
        :disabled="cart.count === 0 || closed"
        @click="router.push(`${base}/cart`)"
        @animationend="bump = false"
      >
        <template v-if="cart.count > 0">
          <span class="cta-main"><AppIcon name="bag" :size="20" /> 前往購物車</span>
          <span class="cta-sub num">{{ cart.count }} 件 · {{ money(cart.total) }} <AppIcon name="arrow-right" :size="18" /></span>
        </template>
        <span v-else class="cta-main"><AppIcon name="bag" /> 選購商品加入購物車</span>
      </button>
    </footer>
  </div>
</template>

<style scoped>
.scroll {
  flex: 1 0 auto;
  padding: 0 14px 28px;
}
.scroll::-webkit-scrollbar {
  display: none;
}

.top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 0 12px;
}
.brand {
  margin: 0;
  font-size: 1.7rem;
  font-weight: 700;
  letter-spacing: 0.01em;
  color: var(--ink);
}
.brand em {
  font-style: normal;
  color: var(--primary);
}
.logo {
  width: auto;
  height: 46px;
  max-width: 240px;
  object-fit: contain;
  object-position: left center;
}
.cart-btn {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin-right: -8px;
  border-radius: 50%;
  color: var(--ink);
  transition:
    transform 140ms var(--ease-out),
    background-color 160ms;
}
.cart-btn:active {
  transform: scale(0.94);
  background: var(--sand-1);
}
.badge {
  position: absolute;
  top: 2px;
  right: 1px;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: var(--radius-pill);
  background: var(--primary);
  color: #fff;
  font-size: 0.75rem;
  font-weight: 700;
  line-height: 22px;
  text-align: center;
  box-shadow: 0 0 0 2px var(--bg);
}
.pop-enter-active {
  transition: transform 300ms var(--ease-spring);
}
.pop-enter-from {
  transform: scale(0.5);
}

.search {
  position: relative;
  margin-bottom: 16px;
}
.search input {
  width: 100%;
  min-height: 50px;
  padding: 0 46px 0 46px;
  border: 1px solid var(--line);
  border-radius: var(--radius-pill);
  background: var(--surface);
  font-size: 1rem;
  box-shadow: var(--shadow-inset);
  transition:
    border-color 180ms,
    box-shadow 180ms;
  -webkit-appearance: none;
}
.search input::-webkit-search-cancel-button {
  display: none;
}
.search input::placeholder {
  color: #9a8b7d;
}
.search input:focus {
  outline: none;
  border-color: var(--sand-3);
  box-shadow: var(--ring);
}
.search-icon {
  position: absolute;
  left: 16px;
  top: 50%;
  translate: 0 -50%;
  color: var(--muted);
  pointer-events: none;
}
.clear {
  position: absolute;
  right: 3px;
  top: 3px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--muted);
}

.banner {
  margin-bottom: 6px;
}
.section-head {
  margin: 26px 0 2px;
  text-align: center;
}
.section-head h2 {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin: 0;
  font-size: 1.6rem;
  font-weight: 700;
  letter-spacing: 0.28em;
  color: var(--ink);
}
/* 中文字距補回右側，讓兩條線對稱 */
.section-head .zh {
  margin-right: -0.28em;
}
.section-head .rule {
  flex: 1;
  max-width: 64px;
  height: 1px;
  background: var(--sand-3);
}
.section-head .en {
  margin: 6px 0 0;
  font-size: 0.72rem;
  font-weight: 500;
  letter-spacing: 0.32em;
  text-transform: uppercase;
  color: var(--muted);
}
.closed {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0 0 14px;
  padding: 12px 16px;
  border-radius: var(--radius);
  background: var(--sand-2);
  color: var(--primary-ink);
  font-weight: 700;
}

.chips {
  position: sticky;
  top: 0;
  z-index: 3;
  display: flex;
  gap: 10px;
  margin: 0 -14px;
  padding: 14px 14px 14px;
  overflow-x: auto;
  scrollbar-width: none;
  background: linear-gradient(var(--bg) 82%, transparent);
}
.chips::-webkit-scrollbar {
  display: none;
}
.chip {
  flex: none;
  min-height: 44px;
  padding: 0 22px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--sand-3);
  background: transparent;
  color: var(--ink-soft);
  font-size: 0.98rem;
  font-weight: 500;
  letter-spacing: 0.06em;
  transition:
    background-color 200ms var(--ease-out),
    color 200ms,
    border-color 200ms,
    box-shadow 200ms,
    transform 120ms;
}
.chip:hover {
  background: var(--sand-1);
}
.chip:active {
  transform: scale(0.96);
}
.chip.on {
  border-color: transparent;
  color: var(--on-primary);
  background: var(--grad-primary);
  box-shadow: var(--shadow-raised);
}

.result-hint {
  margin: 0 2px 12px;
  font-size: 0.9rem;
  color: var(--muted);
}

.grid {
  list-style: none;
  margin: 2px 0 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px 10px;
}
.skeleton {
  aspect-ratio: 1 / 1.32;
  border-radius: var(--radius);
  background: linear-gradient(100deg, var(--sand-1) 30%, #f4ede2 50%, var(--sand-1) 70%);
  background-size: 250% 100%;
  animation: shimmer 1.3s linear infinite;
}
@keyframes shimmer {
  to {
    background-position: -150% 0;
  }
}

.card-enter-active {
  transition:
    opacity 320ms var(--ease-out),
    transform 360ms var(--ease-out);
  transition-delay: calc(min(var(--i), 8) * 30ms);
}
.card-enter-from {
  opacity: 0;
  transform: translateY(8px);
}
.card-leave-active {
  display: none;
}

.state {
  margin: 40px 0;
  text-align: center;
  color: var(--muted);
}
.state p {
  margin: 0;
}
.retry {
  display: block;
  margin: 12px auto 0;
  min-height: 44px;
  padding: 0 20px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  color: var(--primary-ink);
  font-weight: 700;
}

.top-icons {
  display: flex;
  gap: 2px;
  margin-right: -8px;
}
.top-icons .cart-btn {
  margin-right: 0;
}
.info-card {
  position: relative;
  padding-top: 26px;
}
.sheet-close {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--muted);
}
.intro-logo {
  height: 40px;
  width: auto;
  max-width: 70%;
  object-fit: contain;
  margin-bottom: 10px;
}
.intro-text {
  margin: 0 0 14px;
  white-space: pre-wrap;
  line-height: 1.7;
  color: var(--ink-soft);
}
.contact {
  display: grid;
  gap: 8px;
}
.contact-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border-radius: var(--radius-sm);
  background: var(--surface);
  border: 1px solid var(--line);
  color: var(--ink);
  text-decoration: none;
  font-weight: 500;
}
.contact-item :deep(svg) {
  color: var(--primary-ink);
}
.lookup-form {
  display: grid;
  gap: 6px;
}
.lk-label {
  margin-top: 6px;
  font-weight: 700;
  font-size: 0.95rem;
}
.lk-input {
  min-height: 50px;
  padding: 0 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-size: 1rem;
}
.lk-input:focus {
  outline: none;
  border-color: var(--sand-3);
  box-shadow: var(--ring);
}
.lk-error {
  margin: 4px 0 0;
  color: var(--danger);
  font-size: 0.9rem;
}
.lk-btn {
  margin-top: 10px;
  min-height: 52px;
}
.lk-result {
  margin-top: 16px;
  padding: 14px;
  border-radius: var(--radius);
  background: var(--surface);
  border: 1px solid var(--line);
}
.lk-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.lk-head strong {
  margin-right: auto;
  font-size: 1.05rem;
}
.lk-chip {
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  font-size: 0.8rem;
  font-weight: 700;
}
.lk-chip.ok {
  color: #3f6b45;
  background: #e2ecdd;
}
.lk-chip.warn {
  color: var(--primary-ink);
  background: #f3e1d6;
}
.lk-chip.ship {
  color: #9a4a06;
  background: #fde3c4;
}
.lk-chip.done {
  color: #fff;
  background: #3f6b45;
}
.lk-chip.muted {
  color: var(--muted);
  background: var(--sand-1);
}
.lk-result dl {
  display: grid;
  gap: 6px;
  margin: 0;
  font-size: 0.92rem;
}
.lk-result dl div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
.lk-result dt {
  color: var(--muted);
}
.lk-result dd {
  margin: 0;
  text-align: right;
}
.lk-items {
  list-style: none;
  margin: 10px 0 0;
  padding: 10px 0 0;
  border-top: 1px dashed var(--line);
  display: grid;
  gap: 4px;
  font-size: 0.92rem;
  color: var(--ink-soft);
}
.lk-items li,
.lk-total {
  display: flex;
  justify-content: space-between;
}
.lk-total {
  margin: 10px 0 0;
  padding-top: 8px;
  border-top: 1px solid var(--line);
  font-weight: 700;
}
.lk-total strong {
  color: var(--primary-ink);
  font-size: 1.2rem;
}
.share-sheet {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 50%;
  width: min(100%, 480px);
  transform: translateX(-50%);
  z-index: 20;
  display: flex;
  align-items: flex-end;
  background: rgba(45, 32, 22, 0.4);
}
.share-card {
  width: 100%;
  max-height: 80%;
  overflow-y: auto;
  padding: 22px 18px calc(16px + var(--safe-bottom));
  border-radius: 22px 22px 0 0;
  background: var(--bg);
}
.share-card h2 {
  margin: 0 0 12px;
  font-size: 1.25rem;
}
.share-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.share-list li {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--line);
}
.share-list img {
  width: 48px;
  height: 48px;
  border-radius: 10px;
  object-fit: cover;
}
.share-list span {
  flex: 1;
  font-weight: 500;
}
.share-note {
  margin: 10px 0 0;
  font-size: 0.9rem;
  color: var(--muted);
}
.share-actions {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 10px;
  margin-top: 16px;
}
.btn-ghost {
  min-height: 58px;
  padding: 0 22px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--sand-3);
  color: var(--ink-soft);
  font-weight: 700;
}
.fade-up-enter-active,
.fade-up-leave-active {
  transition: opacity 240ms var(--ease-out);
}
.fade-up-enter-active .share-card,
.fade-up-leave-active .share-card {
  transition: transform 320ms var(--ease-out);
}
.fade-up-enter-from,
.fade-up-leave-to {
  opacity: 0;
}
.fade-up-enter-from .share-card,
.fade-up-leave-to .share-card {
  transform: translateY(30%);
}
/* 底部列：像後台的選單列，細細一條固定在畫面底部 */
.dock {
  position: sticky;
  bottom: 0;
  z-index: 8;
  background: rgba(247, 241, 231, 0.92);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid var(--line);
  padding: 8px 14px calc(8px + var(--safe-bottom));
}
.cart-cta {
  justify-content: space-between;
  min-height: 50px;
  padding: 0 18px 0 22px;
  font-size: 1rem;
  letter-spacing: 0.06em;
}
.cart-cta:disabled {
  justify-content: center;
}
.cta-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.cta-sub {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.9rem;
  font-weight: 500;
  letter-spacing: 0.02em;
  opacity: 0.95;
}
.cart-cta.bump {
  animation: bump 360ms var(--ease-spring);
}
@keyframes bump {
  40% {
    transform: scale(1.035);
  }
}
</style>
