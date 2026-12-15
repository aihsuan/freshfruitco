<script setup>
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useAdminStore, stockOf } from '../stores/admin'
import { saveProduct, deleteProduct, fetchCategories, saveCategory, deleteCategory, saveFeatured, saveKind } from '../services/api'
import { MEDIA } from '../config/media'
import { SHOPEE_FEE_RATE, margin, marginText } from '../config/pricing'
import { useToast } from './useToast'
import AppIcon from '../components/AppIcon.vue'
import BottomSheet from './components/BottomSheet.vue'
import ImageUpload from './components/ImageUpload.vue'
import ShopeeExport from './components/ShopeeExport.vue'
import WebExport from './components/WebExport.vue'
import KindManager from './components/KindManager.vue'
import { guessKind } from '../utils/kinds'

const store = useAdminStore()
const { toast } = useToast()

// 預設只列出上架中的商品（下架商品的圖片不用先載入）；切到「全部」或「已下架」才顯示
const filter = ref('on')
// 剛在這個篩選下切換上架狀態的商品先留在列表，避免一按就消失
const keep = ref(new Set())
watch(filter, () => (keep.value = new Set()))
// shown／hidden：上架中的商品，在目前選的社區有沒有顯示（選了單一社區才有這兩個）
const visibleHere = (p) => !!p.communities?.[store.scope]?.is_visible
const FILTERS = {
  all: () => true,
  on: (p) => p.is_active,
  off: (p) => !p.is_active,
  noShopee: (p) => p.is_active && !p.shopee_exported_at,
  noWeb: (p) => p.is_active && !p.web_exported_at,
  shown: (p) => p.is_active && visibleHere(p),
  hidden: (p) => p.is_active && !visibleHere(p),
}
const shown = computed(() => store.products.filter((p) => keep.value.has(p.id) || FILTERS[filter.value](p)))
const counts = computed(() => Object.fromEntries(Object.entries(FILTERS).map(([k, f]) => [k, store.products.filter(f).length])))
const filterGroups = computed(() => [
  [
    { id: 'all', l: '全部' },
    { id: 'on', l: '上架中' },
    { id: 'off', l: '已下架' },
  ],
  [
    { id: 'noShopee', l: '未匯出蝦皮' },
    { id: 'noWeb', l: '未匯入官網' },
  ],
  ...(store.scope === 'all'
    ? []
    : [
        [
          { id: 'shown', l: '此社區顯示' },
          { id: 'hidden', l: '此社區不顯示' },
        ],
      ]),
])
watch(
  () => store.scope,
  (v) => {
    keep.value = new Set()
    if (v === 'all' && ['shown', 'hidden'].includes(filter.value)) filter.value = 'on'
  },
)
// 毛利試算（只在後台顯示）
const groupMargin = computed(() => margin(form.price, form.cost))
const storeMargin = computed(() => margin(form.store_price, form.cost))
const shopeeMargin = computed(() => margin(form.shopee_price, form.cost, SHOPEE_FEE_RATE))
const tone = (m) => (!m ? '' : m.rate < 0 ? 'loss' : m.rate < 0.15 ? 'thin' : 'good')
// 列表：選了單一社區時顯示該社區的價格與剩餘數量；全部社區時顯示上架到幾個社區
const scopeId = computed(() => (store.scope === 'all' ? null : store.scope))
const priceIn = (p) => (scopeId.value ? stockOf(p, scopeId.value).price : p.price)
const stockInfo = (p) => {
  if (!scopeId.value) {
    const n = store.communities.filter((c) => p.communities?.[c.id]?.is_visible).length
    return { text: `${n} / ${store.communities.length} 個社區顯示`, tone: n ? 'stock' : 'none' }
  }
  const st = stockOf(p, scopeId.value)
  if (!st.visible) return { text: '此社區不顯示', tone: 'none' }
  if (st.limit == null) return { text: '未設定數量', tone: 'none' }
  if (st.left <= 0) return { text: '已售完', tone: 'loss' }
  return { text: `剩 ${st.left} / ${st.limit}`, tone: st.left <= 3 ? 'thin' : 'stock' }
}

const feeLabel = `-${Math.round(SHOPEE_FEE_RATE * 100)}%手續費`

/* 分類 */
const categories = ref([])
onMounted(async () => {
  try {
    categories.value = await fetchCategories()
  } catch {
    toast('分類載入失敗')
  }
})
const catLabel = computed(() => Object.fromEntries(categories.value.map((c) => [c.id, c.name])))
const usage = computed(() => {
  const m = {}
  for (const p of store.products) if (p.category) m[p.category] = (m[p.category] || 0) + 1
  return m
})

/* 種類：依商品名稱自動帶入；手動選過就不再自動改 */
const kindOpen = ref(false)
const shopeeOpen = ref(false) // 匯出蝦皮批次上架檔
const webOpen = ref(false) // 匯入官網
const kindLabel = computed(() => Object.fromEntries(store.kinds.map((k) => [k.id, k.name])))
const kindTouched = ref(false)
const addingKind = ref(false)
const newKind = ref('')
const kindBusy = ref(false)
function onNameInput() {
  if (!kindTouched.value) form.kind = guessKind(form.name, store.kinds)
}
async function createKind() {
  const name = newKind.value.trim()
  if (!name) return
  const same = store.kinds.find((k) => k.name === name)
  kindBusy.value = true
  try {
    const k = same || (await saveKind({ name, sort_order: store.kinds.length }))
    if (!same) store.kinds.push(k)
    form.kind = k.id
    kindTouched.value = true
    addingKind.value = false
    newKind.value = ''
    if (!same) toast(`已新增種類「${name}」`)
  } catch (e) {
    toast(e.message || '新增失敗')
  } finally {
    kindBusy.value = false
  }
}

const catOpen = ref(false)
const newCat = ref('')
const catBusy = ref(false)

async function addCategory() {
  const name = newCat.value.trim()
  if (!name) return
  if (categories.value.some((c) => c.name === name)) return toast('已經有這個分類')
  catBusy.value = true
  try {
    categories.value.push(await saveCategory({ name, sort_order: categories.value.length }))
    newCat.value = ''
    toast(`已新增分類「${name}」`)
  } catch (e) {
    toast(e.message || '新增失敗')
  } finally {
    catBusy.value = false
  }
}

async function renameCategory(c, e) {
  const name = e.target.value.trim()
  if (!name) {
    e.target.value = c.name
    return toast('分類名稱不能空白')
  }
  if (name === c.name) return
  try {
    await saveCategory({ id: c.id, name })
    c.name = name
    toast('分類名稱已更新')
  } catch (err) {
    e.target.value = c.name
    toast(err.message || '更新失敗')
  }
}

// 「顯示在全部」：關掉後，這個分類的商品只有點分類或搜尋才看得到
const inAll = (c) => c.show_in_all !== false
const hiddenCat = (p) => categories.value.find((c) => c.id === p.category && !inAll(c))
async function toggleInAll(c) {
  const prev = inAll(c)
  c.show_in_all = !prev
  try {
    await saveCategory({ id: c.id, show_in_all: !prev })
    toast(prev ? `「${c.name}」不會出現在「全部」` : `「${c.name}」會顯示在「全部」`)
  } catch {
    c.show_in_all = prev
    toast('更新失敗，請再試一次')
  }
}

async function moveCategory(i, dir) {
  const list = categories.value
  const j = i + dir
  if (j < 0 || j >= list.length) return
  ;[list[i], list[j]] = [list[j], list[i]]
  try {
    await Promise.all(list.map((c, k) => (c.sort_order !== k ? saveCategory({ id: c.id, sort_order: k }).then(() => (c.sort_order = k)) : null)))
  } catch {
    toast('排序儲存失敗')
  }
}

async function removeCategory(c) {
  const n = usage.value[c.id] || 0
  const msg = n
    ? `「${c.name}」底下有 ${n} 個商品，刪除後這些商品會變成「未分類」（前台只會出現在「全部」）。確定刪除？`
    : `確定刪除分類「${c.name}」？`
  if (!confirm(msg)) return
  try {
    await deleteCategory(c.id)
    categories.value = categories.value.filter((x) => x.id !== c.id)
    store.products.forEach((p) => p.category === c.id && (p.category = null))
    toast('分類已刪除')
  } catch (e) {
    toast(e.message || '刪除失敗')
  }
}

/* 新增 / 編輯 */
const sheetOpen = ref(false)
const saving = ref(false)
const form = reactive({})
const errors = reactive({})

function openForm(p) {
  Object.keys(errors).forEach((k) => delete errors[k])
  Object.assign(form, {
    id: p?.id || '',
    image_url: p?.image_url || '',
    name: p?.name || '',
    spec: p?.spec || '',
    price: p?.price ?? '',
    cost: p?.cost ?? '',
    stock_limit: p?.stock_limit ?? '',
    store_price: p?.store_price ?? '',
    shopee_price: p?.shopee_price ?? '',
    category: p?.category ?? categories.value[0]?.id ?? null,
    kind: p?.kind ?? null,
    is_active: p?.is_active ?? true,
  })
  copying.value = false
  kindTouched.value = !!p?.kind
  addingKind.value = false
  newKind.value = ''
  // 各社區：新增商品時預設全部勾選顯示；價格、數量留空＝沿用預設
  commRows.value = store.communities.map((c) => {
    const cp = p?.communities?.[c.id]
    return {
      community_id: c.id,
      name: c.name,
      is_visible: p ? !!cp?.is_visible : true,
      price: cp?.price ?? '',
      stock_limit: cp?.stock_limit ?? '',
      sold: cp?.sold || 0,
    }
  })
  sheetOpen.value = true
}

// 複製商品：留在同一張表單，改成新增一個商品；按儲存才會建立，編號由系統另外產生（名稱可以相同）
// 先設為下架，改好再打開；已售數量從 0 開始，人氣星號不帶過去
const copying = ref(false)
async function copyProduct() {
  copying.value = true
  form.id = ''
  form.is_active = false
  kindTouched.value = true
  for (const row of commRows.value) row.sold = 0
  Object.keys(errors).forEach((k) => delete errors[k])
  await nextTick()
  document.getElementById('p-name')?.focus()
}

/* 各社區設定 */
const commRows = ref([])
const effPrice = (row) => (row.price === '' || row.price == null ? Number(form.price) || 0 : Number(row.price))
const effLimit = (row) => (row.stock_limit === '' || row.stock_limit == null ? Number(form.stock_limit) : Number(row.stock_limit))
function applyAll(field) {
  // 清空各社區的自訂值＝全部沿用上面的預設
  for (const row of commRows.value) row[field] = ''
  toast(field === 'price' ? '各社區價格已改為沿用預設團購價' : '各社區數量已改為沿用預設數量')
}
function setAllVisible(v) {
  for (const row of commRows.value) row.is_visible = v
}

function validate() {
  Object.keys(errors).forEach((k) => delete errors[k])
  if (!form.image_url) errors.image_url = '請上傳商品圖片'
  if (!form.name.trim()) errors.name = '請輸入商品名稱'
  const price = Number(form.price)
  if (!Number.isInteger(price) || price <= 0) errors.price = '請輸入預設團購價（整數）'
  const limit = Number(form.stock_limit)
  if (form.stock_limit === '' || !Number.isInteger(limit) || limit < 0) errors.stock_limit = '請輸入預設販售數量（整數）'
  for (const row of commRows.value) {
    if (row.price !== '' && (!Number.isInteger(Number(row.price)) || Number(row.price) <= 0)) errors['cp_' + row.community_id] = `${row.name}：價格要是正整數`
    else if (row.stock_limit !== '' && (!Number.isInteger(Number(row.stock_limit)) || Number(row.stock_limit) < 0)) errors['cp_' + row.community_id] = `${row.name}：數量要是整數`
    else if (!errors.stock_limit && effLimit(row) < row.sold) errors['cp_' + row.community_id] = `${row.name}：數量不能少於已售出的 ${row.sold} 份`
  }
  const cost = Number(form.cost)
  if (form.cost === '' || Number.isNaN(cost) || cost < 0) errors.cost = '請輸入進貨成本'
  if (form.store_price !== '' && (!Number.isInteger(Number(form.store_price)) || Number(form.store_price) <= 0))
    errors.store_price = '請輸入正確的店內售價（整數）'
  if (form.shopee_price !== '' && (!Number.isInteger(Number(form.shopee_price)) || Number(form.shopee_price) <= 0))
    errors.shopee_price = '請輸入正確的蝦皮售價（整數）'
  return Object.keys(errors).length === 0
}

async function submit() {
  if (!validate()) return
  saving.value = true
  try {
    const payload = {
      ...form,
      name: form.name.trim(),
      spec: form.spec.trim(),
      price: Number(form.price),
      stock_limit: Number(form.stock_limit),
      cost: Math.round(Number(form.cost) * 100) / 100,
      store_price: form.store_price === '' ? null : Number(form.store_price),
      shopee_price: form.shopee_price === '' ? null : Number(form.shopee_price),
    }
    if (!payload.id) delete payload.id
    const comms = commRows.value.map((row) => ({
      community_id: row.community_id,
      is_visible: row.is_visible,
      price: row.price === '' ? null : Number(row.price),
      stock_limit: row.stock_limit === '' ? null : Number(row.stock_limit),
    }))
    const saved = await saveProduct(payload, comms)
    const i = store.products.findIndex((p) => p.id === saved.id)
    if (i >= 0) store.products[i] = saved
    else store.products.push(saved)
    sheetOpen.value = false
    // 新增的商品如果是下架狀態，也先留在目前的列表上，才找得到
    if (!form.id) keep.value = new Set(keep.value).add(saved.id)
    toast(form.id ? '商品已更新' : saved.is_active ? '商品已上架' : '商品已新增，目前是下架狀態')
  } catch (e) {
    toast(e.message || '儲存失敗，請再試一次')
  } finally {
    saving.value = false
  }
}

/* 人氣商品：每個社區 1～6 樣，前台「全部」時排最前並加星號 */
const MAX_FEATURED = 6
const featuredIn = (cid) =>
  store.products
    .filter((p) => p.communities?.[cid]?.featured_rank)
    .sort((a, b) => a.communities[cid].featured_rank - b.communities[cid].featured_rank)
// 選了單一社區：該社區的人氣商品；全部社區：顯示「幾個社區設為人氣」
const featuredList = computed(() => (scopeId.value ? featuredIn(scopeId.value) : []))
const featuredCount = (p) => store.communities.filter((c) => p.communities?.[c.id]?.featured_rank).length
const isFeatured = (p) => (scopeId.value ? !!p.communities?.[scopeId.value]?.featured_rank : featuredCount(p) > 0)
const starBusy = ref(false)
async function toggleStar(p) {
  // 要變動的社區：單一社區就是它；全部社區＝這個商品有顯示的所有社區
  const targets = scopeId.value
    ? [scopeId.value]
    : store.communities.filter((c) => p.communities?.[c.id]?.is_visible).map((c) => c.id)
  const removing = isFeatured(p)
  const changes = []
  const full = []
  for (const cid of targets) {
    const row = p.communities?.[cid]
    if (!row) continue
    const list = featuredIn(cid).filter((x) => x.id !== p.id)
    if (!removing) {
      if (row.featured_rank) continue
      if (list.length >= MAX_FEATURED) {
        full.push(store.communityName(cid))
        continue
      }
      list.push(p)
    }
    // 重新編號 1、2、3…，只寫有變動的
    const want = new Map(list.map((x, i) => [x.id, i + 1]))
    for (const x of [...featuredIn(cid), p]) {
      const r = x.communities?.[cid]
      if (!r) continue
      const next = want.get(x.id) ?? null
      if ((r.featured_rank ?? null) !== next && !changes.some((c) => c.community_id === cid && c.product_id === x.id))
        changes.push({ community_id: cid, product_id: x.id, featured_rank: next, row: r })
    }
  }
  if (!changes.length) {
    if (full.length) toast(`${full.join('、')} 已經有 ${MAX_FEATURED} 樣人氣商品，請先取消其他的`)
    else if (!targets.length) toast('這個商品目前沒有在任何社區顯示')
    return
  }
  starBusy.value = true
  try {
    await saveFeatured(changes.map(({ row, ...c }) => c))
    for (const c of changes) c.row.featured_rank = c.featured_rank
    toast(
      removing
        ? `${p.name} 已取消人氣商品`
        : `${p.name} 設為人氣商品${full.length ? `（${full.join('、')} 已滿 ${MAX_FEATURED} 樣，未加入）` : ''}${
            hiddenCat(p) ? `，但「${hiddenCat(p).name}」不顯示在「全部」，不會排到最前面` : ''
          }`,
    )
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    starBusy.value = false
  }
}

async function toggle(p) {
  keep.value = new Set(keep.value).add(p.id)
  const prev = p.is_active
  p.is_active = !prev
  try {
    await saveProduct({ id: p.id, is_active: p.is_active })
    toast(p.is_active ? `${p.name} 已上架` : `${p.name} 已下架`)
  } catch {
    p.is_active = prev
    toast('更新失敗，請再試一次')
  }
}

async function remove() {
  if (!confirm(`確定要刪除「${form.name}」嗎？刪除後無法復原，已成立的訂單不受影響。`)) return
  try {
    await deleteProduct(form.id)
    store.products = store.products.filter((p) => p.id !== form.id)
    sheetOpen.value = false
    toast('商品已刪除')
  } catch {
    toast('刪除失敗，請再試一次')
  }
}
</script>

<template>
  <section>
    <div class="title-row">
      <h2 class="page-title serif">商品管理</h2>
      <div class="head-actions">
        <button type="button" class="btn ghost" @click="catOpen = true">分類</button>
        <button type="button" class="btn ghost" @click="kindOpen = true">種類</button>
        <button type="button" class="btn ghost" @click="shopeeOpen = true">匯出蝦皮</button>
        <button type="button" class="btn ghost" @click="webOpen = true">匯入官網</button>
        <button type="button" class="btn primary" @click="openForm()">
          <AppIcon name="plus" :size="18" /> 新增商品
        </button>
      </div>
    </div>

    <div class="segs" role="group" aria-label="篩選商品">
      <div v-for="(g, i) in filterGroups" :key="i" class="seg">
        <button v-for="f in g" :key="f.id" type="button" :class="{ on: filter === f.id }" :aria-pressed="filter === f.id" @click="filter = f.id">
          {{ f.l }} <span class="num">{{ counts[f.id] }}</span>
        </button>
      </div>
    </div>

    <div class="feat panel">
      <p class="feat-head">
        <AppIcon name="star" :size="16" class="feat-star" />
        <strong>人氣商品</strong>
        <span v-if="scopeId" class="num feat-n">{{ featuredList.length }} / {{ MAX_FEATURED }}</span>
      </p>
      <p v-if="scopeId && featuredList.length" class="feat-list">
        <span v-for="(p, i) in featuredList" :key="p.id" class="feat-chip"><span class="num">{{ i + 1 }}</span> {{ p.name }}</span>
      </p>
      <p class="hint feat-hint">
        按商品右邊的星號設定（每個社區最多 {{ MAX_FEATURED }} 樣，依設定順序排）。前台「全部」時排在最前面並標上「人氣」，接著是客人自己買過或加過購物車的商品。
        <template v-if="!scopeId">目前是「全部社區」，按星號會套用到這個商品有顯示的所有社區。</template>
      </p>
    </div>

    <ul v-if="shown.length" class="panel rows">
      <li v-for="p in shown" :key="p.id" class="item" :class="{ off: !p.is_active }">
        <button type="button" class="main" :aria-label="`編輯 ${p.name}`" @click="openForm(p)">
          <img :src="p.image_url" :alt="''" width="64" height="64" loading="lazy" />
          <span class="info">
            <strong>{{ p.name }}</strong>
            <small>{{ catLabel[p.category] || '未分類' }} · {{ kindLabel[p.kind] || '未設種類' }} · {{ p.spec || '未填規格' }}<template v-if="p.shopee_exported_at"> · 已匯出蝦皮</template><template v-if="p.web_exported_at"> · 已匯入官網</template></small>
            <span class="price-row">
              <span class="price serif num">${{ priceIn(p).toLocaleString('zh-TW') }}</span>
              <span v-if="margin(priceIn(p), p.cost)" class="m-badge num" :class="tone(margin(priceIn(p), p.cost))">
                毛利 {{ (margin(priceIn(p), p.cost).rate * 100).toFixed(1) }}%
              </span>
              <span v-else class="m-badge none">未填成本</span>
            </span>
            <span class="m-badge stock-badge num" :class="stockInfo(p).tone">{{ stockInfo(p).text }}</span>
          </span>
        </button>
        <button
          type="button"
          class="star-btn"
          :class="{ on: isFeatured(p) }"
          :aria-pressed="isFeatured(p)"
          :aria-label="`${p.name} ${isFeatured(p) ? '取消人氣商品' : '設為人氣商品'}`"
          :disabled="starBusy"
          @click="toggleStar(p)"
        >
          <AppIcon name="star" :size="22" />
          <span v-if="!scopeId && featuredCount(p)" class="star-n num">{{ featuredCount(p) }}</span>
        </button>
        <button
          type="button"
          role="switch"
          class="switch"
          :aria-checked="p.is_active"
          :aria-label="`${p.name} ${p.is_active ? '上架中' : '已下架'}`"
          @click="toggle(p)"
        />
      </li>
    </ul>
    <p v-else class="panel empty">沒有符合的商品</p>

    <BottomSheet :open="sheetOpen" :title="form.id ? '編輯商品' : copying ? '複製商品' : '新增商品'" @close="sheetOpen = false">
      <form id="product-form" novalidate @submit.prevent="submit">
        <p v-if="copying" class="copy-note">這是複製出來的新商品，儲存後才會建立，原本的商品不會改變。已先設為下架，準備好再打開最下面的「上架販售」。</p>
        <div class="field">
          <span class="label">商品圖片</span>
          <ImageUpload id="p-img" v-model="form.image_url" :spec="MEDIA.product" folder="products" label="上傳商品圖片" />
          <p v-if="errors.image_url" class="error" role="alert">{{ errors.image_url }}</p>
        </div>
        <div class="field">
          <label for="p-name">商品名稱</label>
          <input id="p-name" v-model="form.name" class="input" :class="{ invalid: errors.name }" placeholder="例：青森蜜蘋果" @input="onNameInput" />
          <p v-if="errors.name" class="error" role="alert">{{ errors.name }}</p>
        </div>
        <div class="field">
          <label for="p-spec">規格</label>
          <input id="p-spec" v-model="form.spec" class="input" placeholder="例：日本青森 · 4 入" />
        </div>
        <div class="field">
          <label for="p-cat">分類</label>
          <select id="p-cat" v-model="form.category" class="input">
            <option :value="null">未分類</option>
            <option v-for="c in categories" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </div>

        <div class="field">
          <label for="p-kind">商品種類 <small>（後台統計用，前台不顯示）</small></label>
          <div class="kind-row">
            <select id="p-kind" v-model="form.kind" class="input" @change="kindTouched = true">
              <option :value="null">未設定</option>
              <option v-for="k in store.kinds" :key="k.id" :value="k.id">{{ k.name }}</option>
            </select>
            <button type="button" class="btn soft" :aria-expanded="addingKind" @click="addingKind = !addingKind"><AppIcon name="plus" :size="16" /> 新增種類</button>
          </div>
          <div v-if="addingKind" class="kind-row">
            <label for="p-kind-new" class="sr-only">新種類名稱</label>
            <input id="p-kind-new" v-model="newKind" class="input" maxlength="12" placeholder="例：水蜜桃" @keydown.enter.prevent="createKind" />
            <button type="button" class="btn primary" :disabled="!newKind.trim() || kindBusy" @click="createKind">加入</button>
          </div>
          <p class="hint">會依商品名稱自動帶入，也可以自己改。</p>
        </div>

        <div class="field">
          <label for="p-stock">預設販售數量 <small>（每個社區本期可賣幾份）</small><span class="req" aria-hidden="true">*</span></label>
          <input id="p-stock" v-model="form.stock_limit" class="input num" :class="{ invalid: errors.stock_limit }" type="number" inputmode="numeric" min="0" step="1" placeholder="20" />
          <p v-if="errors.stock_limit" class="error" role="alert">{{ errors.stock_limit }}</p>
          <p v-else class="hint">各社區沒有另外設定數量時用這個；已售數量各社區分開計算。</p>
        </div>

        <fieldset class="price-card">
          <legend>價格</legend>
          <p class="private-note">前台顯示的是各社區的團購價（沒另外設定就用預設團購價）；成本、店內售價、蝦皮售價只在後台試算用。</p>
          <div class="field">
            <label for="p-cost">進貨成本（每單位）<span class="req" aria-hidden="true">*</span></label>
            <input id="p-cost" v-model="form.cost" class="input num" :class="{ invalid: errors.cost }" type="number" inputmode="decimal" min="0" step="0.01" placeholder="39.2" />
            <p v-if="errors.cost" class="error" role="alert">{{ errors.cost }}</p>
          </div>
          <div class="field group-price">
            <label for="p-price">預設團購價 <small>（前台顯示）</small><span class="req" aria-hidden="true">*</span></label>
            <input id="p-price" v-model="form.price" class="input num" :class="{ invalid: errors.price }" type="number" inputmode="numeric" min="1" step="1" placeholder="45" />
            <p v-if="errors.price" class="error" role="alert">{{ errors.price }}</p>
            <p v-else-if="groupMargin" class="m-text num" :class="tone(groupMargin)" aria-live="polite">{{ marginText(groupMargin) }}</p>
          </div>
          <div class="two">
            <div class="field">
              <label for="p-store">店內售價 <small>（參考）</small></label>
              <input id="p-store" v-model="form.store_price" class="input num" :class="{ invalid: errors.store_price }" type="number" inputmode="numeric" min="1" step="1" placeholder="50" />
              <p v-if="errors.store_price" class="error" role="alert">{{ errors.store_price }}</p>
              <p v-else-if="storeMargin" class="m-text num" :class="tone(storeMargin)" aria-live="polite">{{ marginText(storeMargin) }}</p>
            </div>
            <div class="field">
              <label for="p-shopee">蝦皮售價 <small>({{ feeLabel }})</small></label>
              <input id="p-shopee" v-model="form.shopee_price" class="input num" :class="{ invalid: errors.shopee_price }" type="number" inputmode="numeric" min="1" step="1" placeholder="65" />
              <p v-if="errors.shopee_price" class="error" role="alert">{{ errors.shopee_price }}</p>
              <p v-else-if="shopeeMargin" class="m-text num" :class="tone(shopeeMargin)" aria-live="polite">{{ marginText(shopeeMargin) }}</p>
            </div>
          </div>
        </fieldset>

        <fieldset class="price-card comm-card">
          <legend>各社區設定</legend>
          <p class="private-note">勾選要在哪些社區顯示。價格、數量留空就沿用上面的預設值。</p>
          <div class="comm-tools">
            <button type="button" class="link-btn" @click="setAllVisible(true)">全部顯示</button>
            <button type="button" class="link-btn" @click="setAllVisible(false)">全部隱藏</button>
            <button type="button" class="link-btn" @click="applyAll('price')">價格全部用預設</button>
            <button type="button" class="link-btn" @click="applyAll('stock_limit')">數量全部用預設</button>
          </div>
          <div class="comm-head" aria-hidden="true"><span>社區</span><span>團購價</span><span>數量</span></div>
          <div v-for="row in commRows" :key="row.community_id" class="comm-row" :class="{ hidden: !row.is_visible }">
            <label class="comm-name">
              <input v-model="row.is_visible" type="checkbox" />
              <span>{{ row.name }}</span>
            </label>
            <input v-model="row.price" class="input num small-in" type="number" inputmode="numeric" min="1" step="1" :placeholder="String(form.price || '預設')" :aria-label="`${row.name} 團購價`" />
            <input v-model="row.stock_limit" class="input num small-in" type="number" inputmode="numeric" min="0" step="1" :placeholder="String(form.stock_limit || '預設')" :aria-label="`${row.name} 販售數量`" />
            <p class="comm-meta num">
              已售 {{ row.sold }}<template v-if="!Number.isNaN(effLimit(row)) && form.stock_limit !== ''">，剩 {{ Math.max(effLimit(row) - row.sold, 0) }}</template>
              <template v-if="margin(effPrice(row), form.cost)"> · 毛利 {{ (margin(effPrice(row), form.cost).rate * 100).toFixed(1) }}%</template>
            </p>
            <p v-if="errors['cp_' + row.community_id]" class="error comm-err" role="alert">{{ errors['cp_' + row.community_id] }}</p>
          </div>
          <p v-if="!commRows.length" class="hint">還沒有社區，請先到「團購設定」新增社區。</p>
        </fieldset>

        <div class="field row-switch">
          <span class="label">上架販售（所有社區的總開關）</span>
          <button type="button" role="switch" class="switch" :aria-checked="form.is_active" aria-label="上架販售" @click="form.is_active = !form.is_active" />
        </div>
      </form>
      <template #footer>
        <button v-if="form.id" type="button" class="btn danger" aria-label="刪除商品" @click="remove"><AppIcon name="trash" :size="18" /></button>
        <button v-if="form.id" type="button" class="btn ghost" :disabled="saving" @click="copyProduct"><AppIcon name="copy" :size="18" /> 複製</button>
        <button type="submit" form="product-form" class="btn primary grow" :disabled="saving">
          <AppIcon name="upload" :size="18" /> {{ saving ? '儲存中…' : form.id ? '儲存變更' : copying ? '建立商品' : '上傳商品' }}
        </button>
      </template>
    </BottomSheet>

    <ShopeeExport :open="shopeeOpen" @close="shopeeOpen = false" />
    <WebExport :open="webOpen" @close="webOpen = false" />

    <BottomSheet :open="kindOpen" title="商品種類" @close="kindOpen = false">
      <KindManager />
    </BottomSheet>

    <BottomSheet :open="catOpen" title="分類管理" @close="catOpen = false">
      <p class="hint cat-hint">點名稱直接修改；前台只會顯示有上架商品的分類，順序跟這裡一樣，排在「全部」右邊。關掉「顯示在全部」的分類，客人要點該分類或搜尋才看得到商品。</p>
      <ul class="cat-list">
        <li v-for="(c, i) in categories" :key="c.id">
          <div class="order-btns">
            <button type="button" :disabled="i === 0" :aria-label="`${c.name} 往上`" @click="moveCategory(i, -1)"><AppIcon name="chevron-down" :size="18" class="up" /></button>
            <button type="button" :disabled="i === categories.length - 1" :aria-label="`${c.name} 往下`" @click="moveCategory(i, 1)"><AppIcon name="chevron-down" :size="18" /></button>
          </div>
          <label :for="`cat-${c.id}`" class="sr-only">分類名稱</label>
          <input :id="`cat-${c.id}`" class="input" :value="c.name" maxlength="12" @change="renameCategory(c, $event)" @keydown.enter="$event.target.blur()" />
          <span class="cat-count num">{{ usage[c.id] || 0 }} 項</span>
          <button type="button" class="cat-del" :aria-label="`刪除 ${c.name}`" @click="removeCategory(c)"><AppIcon name="trash" :size="18" /></button>
          <div class="cat-all">
            <span aria-hidden="true">顯示在「全部」</span>
            <button type="button" role="switch" class="switch" :aria-checked="inAll(c)" :aria-label="`${c.name} 顯示在全部`" @click="toggleInAll(c)" />
          </div>
        </li>
      </ul>
      <form class="cat-add" @submit.prevent="addCategory">
        <label for="cat-new" class="sr-only">新分類名稱</label>
        <input id="cat-new" v-model="newCat" class="input" maxlength="12" placeholder="新分類，例如：韓國水果" />
        <button type="submit" class="btn soft" :disabled="!newCat.trim() || catBusy"><AppIcon name="plus" :size="18" /> 新增</button>
      </form>
    </BottomSheet>
  </section>
</template>

<style scoped>
.title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin: 12px 0 14px;
}
.page-title {
  margin: 0;
  white-space: nowrap;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.copy-note {
  margin: 0 0 14px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
  font-size: 0.88rem;
  line-height: 1.6;
}
.kind-row {
  display: flex;
  gap: 8px;
}
.kind-row + .kind-row {
  margin-top: 8px;
}
.kind-row .input {
  flex: 1;
  min-width: 0;
}
.kind-row .btn {
  flex: none;
}
.cat-hint {
  margin-bottom: 12px;
}
.cat-list {
  list-style: none;
  margin: 0 0 14px;
  padding: 0;
  display: grid;
  gap: 8px;
}
.cat-list li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--line);
}
.cat-all {
  flex: 0 0 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 44px;
  padding-left: 44px;
  font-size: 0.9rem;
  color: var(--ink-soft);
}
.cat-list .input {
  flex: 1;
  min-width: 0;
}
.order-btns {
  display: grid;
}
.order-btns button {
  display: grid;
  place-items: center;
  width: 36px;
  height: 24px;
  color: var(--ink-soft);
}
.order-btns button:disabled {
  opacity: 0.25;
}
.order-btns .up {
  transform: rotate(180deg);
}
.cat-count {
  flex: none;
  width: 40px;
  text-align: right;
  font-size: 0.85rem;
  color: var(--muted);
}
.cat-del {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  color: var(--danger);
}
.cat-add {
  display: flex;
  gap: 8px;
}
.segs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}
.seg {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
}
.seg button {
  min-height: 36px;
  padding: 0 14px;
  border-radius: var(--radius-pill);
  font-size: 0.9rem;
  color: var(--muted);
}
.seg button.on {
  background: var(--surface);
  color: var(--ink);
  font-weight: 700;
  box-shadow: 0 1px 3px rgba(90, 60, 35, 0.15);
}
.seg .num {
  margin-left: 2px;
  opacity: 0.7;
}

.item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-right: 14px;
}
.main {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 10px 0 10px 12px;
  text-align: left;
}
.main img {
  flex: none;
  width: 64px;
  height: 64px;
  border-radius: 12px;
  object-fit: cover;
  background: var(--sand-1);
}
.info {
  display: grid;
  min-width: 0;
}
.info small {
  font-size: 0.82rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.price {
  font-weight: 700;
  color: var(--primary-ink);
}
.star-btn {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  border-radius: 50%;
  color: var(--sand-3);
  transition:
    color 160ms,
    transform 160ms var(--ease-spring);
}
.star-btn:hover {
  color: var(--primary);
}
.star-btn.on {
  color: var(--primary);
}
.star-btn.on :deep(svg path) {
  fill: currentColor;
}
.star-btn:active {
  transform: scale(0.88);
}
.star-n {
  position: absolute;
  right: 2px;
  bottom: 4px;
  min-width: 16px;
  padding: 0 4px;
  border-radius: var(--radius-pill);
  background: var(--surface);
  color: var(--primary-ink);
  font-size: 0.68rem;
  font-weight: 700;
  line-height: 16px;
  box-shadow: 0 0 0 1px var(--line);
}
.feat {
  margin-bottom: 12px;
  padding: 12px 14px;
}
.feat-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
}
.feat-star {
  color: var(--primary);
}
.feat-star :deep(path) {
  fill: currentColor;
}
.feat-n {
  margin-left: auto;
  font-size: 0.85rem;
  color: var(--muted);
}
.feat-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 0;
}
.feat-chip {
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  font-size: 0.85rem;
}
.feat-chip .num {
  color: var(--primary-ink);
  font-weight: 700;
}
.feat-hint {
  margin: 8px 0 0;
}
.item.off .main {
  opacity: 0.5;
}

.comm-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin-bottom: 8px;
}
.link-btn {
  min-height: 32px;
  color: var(--primary-ink);
  font-size: 0.85rem;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.comm-head,
.comm-row {
  display: grid;
  grid-template-columns: 1fr 84px 70px;
  gap: 8px;
  align-items: center;
}
.comm-head {
  font-size: 0.78rem;
  color: var(--muted);
  padding-bottom: 4px;
}
.comm-row {
  padding: 8px 0;
  border-top: 1px solid var(--line);
}
.comm-row.hidden .comm-name span,
.comm-row.hidden .small-in {
  opacity: 0.45;
}
.comm-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  font-weight: 700;
  cursor: pointer;
}
.comm-name input {
  width: 20px;
  height: 20px;
  accent-color: var(--primary);
}
.small-in {
  min-height: 40px;
  padding: 0 8px;
}
.comm-meta {
  grid-column: 1 / -1;
  margin: -2px 0 0 28px;
  font-size: 0.78rem;
  color: var(--muted);
}
.comm-err {
  grid-column: 1 / -1;
  margin-left: 28px;
}
.price-card {
  margin: 0 0 16px;
  padding: 14px 14px 2px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
}
.price-card legend {
  padding: 0 6px;
  font-weight: 700;
  color: var(--muted);
}
.group-price .input {
  border-color: var(--sand-3);
  font-weight: 700;
}
.private-note {
  margin: 0 0 12px;
  font-size: 0.8rem;
  color: var(--muted);
}
.req {
  margin-left: 2px;
  color: var(--danger);
}
label small {
  font-weight: 400;
  color: var(--muted);
}
.m-text {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 700;
}
.good {
  color: var(--ok-ink);
}
.thin {
  color: #9a6a12;
}
.loss {
  color: var(--danger);
}
.price-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.m-badge {
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  font-size: 0.75rem;
  font-weight: 700;
  background: var(--ok-bg);
}
.m-badge.thin {
  background: #f6ead2;
}
.m-badge.loss {
  background: #f6dcd8;
}
.stock-badge {
  justify-self: start;
  margin-top: 4px;
}
.m-badge.stock {
  color: var(--ink-soft);
  background: var(--sand-1);
}
.m-badge.none {
  color: var(--muted);
  background: var(--muted-bg);
}
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.row-switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.grow {
  flex: 1;
}
#product-form :deep(.drop) {
  max-width: 240px;
  margin: 0 auto;
}
</style>
