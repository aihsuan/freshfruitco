<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { fetchCategories } from '../services/api'
import { useBase } from '../composables/useBase'
import { useSiteStore } from '../stores/site'
import { MEDIA } from '../config/media'
import { decodeCart } from '../utils/shareCart'
import { FEATURES } from '../config/features'
import { money } from '../utils/format'
import ProductCard from '../components/ProductCard.vue'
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
const loading = computed(() => site.loading)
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
const visible = computed(() => {
  const q = norm(keyword.value)
  return products.value.filter(
    (p) =>
      (active.value === 'all' || p.category === active.value) &&
      (!q || norm(p.name).includes(q) || norm(p.spec).includes(q)),
  )
})

async function load(force = false) {
  const [c] = await Promise.all([fetchCategories().catch(() => []), site.load(String(route.params.slug), force)])
  allCategories.value = c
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
        <button type="button" class="cart-btn" :aria-label="`購物車，${cart.count} 件`" @click="router.push(`${base}/cart`)">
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
          <span class="cta-main">前往購物車 <AppIcon name="arrow-right" /></span>
          <span class="cta-sub num">{{ cart.count }} 件 · {{ money(cart.total) }}</span>
        </template>
        <span v-else class="cta-main"><AppIcon name="bag" /> 選購商品加入購物車</span>
      </button>
    </footer>
  </div>
</template>

<style scoped>
.scroll {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 14px 32px;
  scrollbar-width: none;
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

.share-sheet {
  position: absolute;
  inset: 0;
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
.dock {
  position: relative;
  padding: 12px 14px calc(14px + var(--safe-bottom));
  background: linear-gradient(transparent, var(--bg) 35%);
  margin-top: -24px;
}
.cart-cta {
  flex-direction: column;
  gap: 0;
  min-height: 66px;
}
.cta-main {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.cta-sub {
  font-size: 0.86rem;
  font-weight: 500;
  letter-spacing: 0.04em;
  opacity: 0.9;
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
