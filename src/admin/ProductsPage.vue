<script setup>
import { computed, onMounted, reactive, ref } from 'vue'
import { useAdminStore } from '../stores/admin'
import { saveProduct, deleteProduct, fetchCategories, saveCategory, deleteCategory } from '../services/api'
import { MEDIA } from '../config/media'
import { SHOPEE_FEE_RATE, margin, marginText } from '../config/pricing'
import { useToast } from './useToast'
import AppIcon from '../components/AppIcon.vue'
import BottomSheet from './components/BottomSheet.vue'
import ImageUpload from './components/ImageUpload.vue'

const store = useAdminStore()
const { toast } = useToast()

const filter = ref('all')
const shown = computed(() =>
  store.products.filter((p) => filter.value === 'all' || (filter.value === 'on' ? p.is_active : !p.is_active)),
)
const counts = computed(() => ({
  all: store.products.length,
  on: store.products.filter((p) => p.is_active).length,
  off: store.products.filter((p) => !p.is_active).length,
}))
// 毛利試算（只在後台顯示）
const groupMargin = computed(() => margin(form.price, form.cost))
const storeMargin = computed(() => margin(form.store_price, form.cost))
const shopeeMargin = computed(() => margin(form.shopee_price, form.cost, SHOPEE_FEE_RATE))
const tone = (m) => (!m ? '' : m.rate < 0 ? 'loss' : m.rate < 0.15 ? 'thin' : 'good')
// 庫存顯示
const stockInfo = (p) => {
  if (p.stock_limit == null) return { text: '未設定數量', tone: 'none' }
  const left = p.stock_limit - (p.sold || 0)
  if (left <= 0) return { text: '已售完', tone: 'loss' }
  return { text: `剩 ${left} / ${p.stock_limit}`, tone: left <= 3 ? 'thin' : 'stock' }
}
const formLeft = computed(() => {
  const n = Number(form.stock_limit)
  return form.stock_limit === '' || Number.isNaN(n) ? null : n - (form.sold || 0)
})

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
    sold: p?.sold ?? 0,
    store_price: p?.store_price ?? '',
    shopee_price: p?.shopee_price ?? '',
    category: p?.category ?? categories.value[0]?.id ?? null,
    is_active: p?.is_active ?? true,
  })
  sheetOpen.value = true
}

function validate() {
  Object.keys(errors).forEach((k) => delete errors[k])
  if (!form.image_url) errors.image_url = '請上傳商品圖片'
  if (!form.name.trim()) errors.name = '請輸入商品名稱'
  const price = Number(form.price)
  if (!Number.isInteger(price) || price <= 0) errors.price = '請輸入社區團購價（整數）'
  const limit = Number(form.stock_limit)
  if (form.stock_limit === '' || !Number.isInteger(limit) || limit < 0) errors.stock_limit = '請輸入販售數量（整數）'
  else if (limit < form.sold) errors.stock_limit = `不能少於已售出的 ${form.sold} 份`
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
    const saved = await saveProduct(payload)
    const i = store.products.findIndex((p) => p.id === saved.id)
    if (i >= 0) store.products[i] = saved
    else store.products.push(saved)
    sheetOpen.value = false
    toast(form.id ? '商品已更新' : '商品已上架')
  } catch (e) {
    toast(e.message || '儲存失敗，請再試一次')
  } finally {
    saving.value = false
  }
}

async function toggle(p) {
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
        <button type="button" class="btn ghost" @click="catOpen = true">分類管理</button>
        <button type="button" class="btn primary" @click="openForm()">
          <AppIcon name="plus" :size="18" /> 新增商品
        </button>
      </div>
    </div>

    <div class="seg" role="group" aria-label="篩選商品">
      <button v-for="f in [{ id: 'all', l: '全部' }, { id: 'on', l: '上架中' }, { id: 'off', l: '已下架' }]" :key="f.id" type="button" :class="{ on: filter === f.id }" :aria-pressed="filter === f.id" @click="filter = f.id">
        {{ f.l }} <span class="num">{{ counts[f.id] }}</span>
      </button>
    </div>

    <ul v-if="shown.length" class="panel rows">
      <li v-for="p in shown" :key="p.id" class="item" :class="{ off: !p.is_active }">
        <button type="button" class="main" :aria-label="`編輯 ${p.name}`" @click="openForm(p)">
          <img :src="p.image_url" :alt="''" width="64" height="64" loading="lazy" />
          <span class="info">
            <strong>{{ p.name }}</strong>
            <small>{{ catLabel[p.category] || '未分類' }} · {{ p.spec || '未填規格' }}</small>
            <span class="price-row">
              <span class="price serif num">${{ p.price.toLocaleString('zh-TW') }}</span>
              <span v-if="margin(p.price, p.cost)" class="m-badge num" :class="tone(margin(p.price, p.cost))">
                毛利 {{ (margin(p.price, p.cost).rate * 100).toFixed(1) }}%
              </span>
              <span v-else class="m-badge none">未填成本</span>
            </span>
            <span class="m-badge stock-badge num" :class="stockInfo(p).tone">{{ stockInfo(p).text }}</span>
          </span>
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

    <BottomSheet :open="sheetOpen" :title="form.id ? '編輯商品' : '新增商品'" @close="sheetOpen = false">
      <form id="product-form" novalidate @submit.prevent="submit">
        <div class="field">
          <span class="label">商品圖片</span>
          <ImageUpload id="p-img" v-model="form.image_url" :spec="MEDIA.product" folder="products" label="上傳商品圖片" />
          <p v-if="errors.image_url" class="error" role="alert">{{ errors.image_url }}</p>
        </div>
        <div class="field">
          <label for="p-name">商品名稱</label>
          <input id="p-name" v-model="form.name" class="input" :class="{ invalid: errors.name }" placeholder="例：青森蜜蘋果" />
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
          <label for="p-stock">販售數量 <small>（本期可賣幾份）</small><span class="req" aria-hidden="true">*</span></label>
          <input id="p-stock" v-model="form.stock_limit" class="input num" :class="{ invalid: errors.stock_limit }" type="number" inputmode="numeric" min="0" step="1" placeholder="20" />
          <p v-if="errors.stock_limit" class="error" role="alert">{{ errors.stock_limit }}</p>
          <p v-else class="hint num">
            已售 {{ form.sold }} 份<template v-if="formLeft !== null">，剩 {{ Math.max(formLeft, 0) }} 份{{ formLeft <= 0 ? '（前台顯示已售完）' : '' }}</template>
          </p>
        </div>

        <fieldset class="price-card">
          <legend>價格</legend>
          <p class="private-note">只有「社區團購價」會顯示在前台；成本、店內售價、蝦皮售價只在後台試算用。</p>
          <div class="field">
            <label for="p-cost">進貨成本（每單位）<span class="req" aria-hidden="true">*</span></label>
            <input id="p-cost" v-model="form.cost" class="input num" :class="{ invalid: errors.cost }" type="number" inputmode="decimal" min="0" step="0.01" placeholder="39.2" />
            <p v-if="errors.cost" class="error" role="alert">{{ errors.cost }}</p>
          </div>
          <div class="field group-price">
            <label for="p-price">社區團購價 <small>（前台顯示）</small><span class="req" aria-hidden="true">*</span></label>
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

        <div class="field row-switch">
          <span class="label">上架販售</span>
          <button type="button" role="switch" class="switch" :aria-checked="form.is_active" aria-label="上架販售" @click="form.is_active = !form.is_active" />
        </div>
      </form>
      <template #footer>
        <button v-if="form.id" type="button" class="btn danger" @click="remove"><AppIcon name="trash" :size="18" /></button>
        <button type="submit" form="product-form" class="btn primary grow" :disabled="saving">
          <AppIcon name="upload" :size="18" /> {{ saving ? '儲存中…' : form.id ? '儲存變更' : '上傳商品' }}
        </button>
      </template>
    </BottomSheet>

    <BottomSheet :open="catOpen" title="分類管理" @close="catOpen = false">
      <p class="hint cat-hint">點名稱直接修改；前台只會顯示有上架商品的分類。</p>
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
  margin: 12px 0 14px;
}
.page-title {
  margin: 0;
  font-size: 1.7rem;
  letter-spacing: 0.04em;
}
.head-actions {
  display: flex;
  gap: 8px;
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
  align-items: center;
  gap: 8px;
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
.seg {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 12px;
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
.item.off .main {
  opacity: 0.5;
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
