<script setup>
// 匯入官網：登入官網員工帳號 → 勾選商品 → 補商品介紹、價格、商品系列 → 直接建立成官網商品（上架）
import { computed, ref, watch } from 'vue'
import { useAdminStore } from '../../stores/admin'
import { draftsOf, problemsOf, ringoEditUrl, RINGO } from '../../utils/ringo'
import { ringoSignIn, ringoSignOut, ringoCollections, importToRingo } from '../../services/ringo'
import { markWebExported } from '../../services/api'
import { useToast } from '../useToast'
import BottomSheet from './BottomSheet.vue'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const store = useAdminStore()
const { toast } = useToast()

// 1. 登入官網（只存在記憶體，關掉頁面就登出）
const user = ref(null)
const email = ref('')
const password = ref('')
const loginError = ref('')
const loggingIn = ref(false)
const collections = ref([])

async function login() {
  loginError.value = ''
  loggingIn.value = true
  try {
    const u = await ringoSignIn(email.value.trim(), password.value)
    collections.value = await ringoCollections()
    user.value = u
  } catch (err) {
    loginError.value = err.message || '登入失敗'
  } finally {
    password.value = ''
    loggingIn.value = false
  }
}
async function logout() {
  await ringoSignOut()
  user.value = null
  drafts.value = []
  picked.value = new Set()
}

// 2. 勾選商品
const picked = ref(new Set())
const onlyNew = ref(true)
const busy = ref('')
const results = ref([]) // [{ name, id }]

watch(
  () => props.open,
  (v) => {
    if (!v || busy.value) return
    picked.value = new Set()
    drafts.value = []
    results.value = []
  },
)

const fmt = (iso) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}
const money = (n) => `$${Number(n).toLocaleString('en-US')}`
const list = computed(() =>
  store.products
    .filter((p) => p.is_active && (!onlyNew.value || !p.web_exported_at || picked.value.has(p.id)))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || (a.spec || '').localeCompare(b.spec || '', 'zh-Hant', { numeric: true })),
)
function toggle(id) {
  const s = new Set(picked.value)
  if (!s.delete(id)) s.add(id)
  picked.value = s
}

// 3. 每組（同名合成一個官網商品）可以先改內容；勾選改變時保留已經填好的內容
const drafts = ref([])
watch(picked, (ids) => {
  const fresh = draftsOf(store.products.filter((p) => ids.has(p.id)))
  const old = new Map(drafts.value.map((d) => [d.key, d]))
  drafts.value = fresh.map((d) => {
    const prev = old.get(d.key)
    if (!prev) return d
    const prevItems = new Map(prev.items.map((i) => [i.id, i]))
    return { ...d, name: prev.name, description: prev.description, collections: prev.collections, temp: prev.temp, slug: prev.slug, sku: prev.sku, items: d.items.map((i) => prevItems.get(i.id) || i) }
  })
})
const checks = computed(() => new Map(drafts.value.map((d) => [d.key, problemsOf(d)])))
const ready = computed(() => drafts.value.filter((d) => !checks.value.get(d.key).length))

function toggleCollection(d, slug) {
  d.collections = d.collections.includes(slug) ? d.collections.filter((s) => s !== slug) : [...d.collections, slug]
}
function applyAll(d) {
  for (const x of drafts.value) {
    x.collections = [...d.collections]
    x.temp = d.temp
  }
  toast('已套用到這次的全部商品')
}

async function run() {
  const todo = ready.value.slice()
  if (!todo.length) return
  results.value = []
  for (const [n, d] of todo.entries()) {
    const head = `${n + 1} / ${todo.length}「${d.name}」`
    try {
      busy.value = head
      const id = await importToRingo(d, (step) => (busy.value = `${head} ${step}`))
      const ids = d.items.map((i) => i.id)
      const patch = await markWebExported(ids, id, d.description.trim())
      for (const p of store.products) if (ids.includes(p.id)) Object.assign(p, patch)
      results.value.push({ name: d.name, id })
    } catch (err) {
      busy.value = ''
      toast(`「${d.name}」匯入失敗：${err.message || '請再試一次'}`)
      break
    }
  }
  busy.value = ''
  const doneIds = new Set(todo.filter((d) => results.value.some((r) => r.name === d.name)).flatMap((d) => d.items.map((i) => i.id)))
  picked.value = new Set([...picked.value].filter((id) => !doneIds.has(id)))
}
</script>

<template>
  <BottomSheet :open="open" title="匯入官網" @close="emit('close')">
    <section class="step">
      <h4>1. 登入官網員工帳號</h4>
      <div v-if="user" class="who">
        <span>已登入 <strong>{{ user.email }}</strong></span>
        <button type="button" class="btn ghost sm" :disabled="!!busy" @click="logout">登出</button>
      </div>
      <form v-else class="login" @submit.prevent="login">
        <label class="sr-only" for="ringo-email">官網帳號 Email</label>
        <input id="ringo-email" v-model="email" class="input" type="email" placeholder="官網後台登入的 Email" autocomplete="off" required />
        <label class="sr-only" for="ringo-pw">官網密碼</label>
        <input id="ringo-pw" v-model="password" class="input" type="password" placeholder="官網密碼" autocomplete="off" required />
        <button type="submit" class="btn primary" :disabled="loggingIn">{{ loggingIn ? '登入中…' : '登入官網' }}</button>
      </form>
      <p v-if="loginError" class="bad" role="alert">{{ loginError }}</p>
      <p class="hint">使用 {{ RINGO.site.replace('https://', '') }} 後台的帳號。登入只在這個畫面有效，重新整理或關掉頁面就會登出。</p>
    </section>

    <template v-if="user">
      <section class="step">
        <div class="step-head">
          <h4>2. 勾選要上官網的商品 <small class="num">已選 {{ picked.size }}</small></h4>
          <label class="only"><input v-model="onlyNew" type="checkbox" /> 只看未匯入</label>
        </div>
        <ul v-if="list.length" class="plist">
          <li v-for="p in list" :key="p.id">
            <label>
              <input type="checkbox" :checked="picked.has(p.id)" :disabled="!!busy" @change="toggle(p.id)" />
              <img :src="p.image_url" alt="" width="44" height="44" loading="lazy" />
              <span class="pinfo">
                <strong>{{ p.name }}</strong>
                <small>{{ p.spec || '未填規格' }}<template v-if="p.web_exported_at"> · {{ fmt(p.web_exported_at) }} 已匯入</template></small>
              </span>
              <span class="num price" :class="{ miss: !p.store_price }">{{ p.store_price ? money(p.store_price) : '未填店內售價' }}</span>
            </label>
          </li>
        </ul>
        <p v-else class="hint">{{ onlyNew ? '上架中的商品都匯入過了。' : '沒有上架中的商品。' }}</p>
      </section>

      <section v-if="drafts.length" class="step">
        <h4>3. 確認官網內容 <small>{{ picked.size }} 個商品 → 官網 {{ drafts.length }} 個商品</small></h4>
        <p class="hint">同名商品合成一個官網商品，規格變成官網的規格選項。售價預設帶店內售價，可以修改。</p>
        <article v-for="d in drafts" :key="d.key" class="card" :class="{ invalid: checks.get(d.key).length }">
          <div class="row">
            <label :for="`n-${d.key}`">商品名稱</label>
            <input :id="`n-${d.key}`" v-model="d.name" class="input" maxlength="80" />
          </div>
          <div class="two">
            <div class="row">
              <label :for="`s-${d.key}`">網址代稱 <small>（留空自動產生）</small></label>
              <input :id="`s-${d.key}`" v-model="d.slug" class="input" placeholder="例如 japan-persimmon" autocapitalize="off" spellcheck="false" maxlength="80" />
            </div>
            <div class="row">
              <label :for="`k-${d.key}`">SKU <small>（留空自動產生）</small></label>
              <input :id="`k-${d.key}`" v-model="d.sku" class="input" placeholder="例如 JP-PERSIMMON-6" autocapitalize="characters" spellcheck="false" maxlength="40" />
            </div>
          </div>
          <div class="row">
            <label :for="`d-${d.key}`">商品介紹 <small>（可留空，到官網再寫）</small></label>
            <textarea :id="`d-${d.key}`" v-model="d.description" class="input" rows="4" placeholder="產地、口感、保存方式…" />
          </div>
          <div class="row">
            <span class="lbl">{{ d.items.length > 1 ? '規格與售價' : '售價' }}</span>
            <div v-for="it in d.items" :key="it.id" class="variant">
              <img :src="it.image_url" alt="" width="40" height="40" loading="lazy" />
              <input v-model="it.label" class="input" :aria-label="`${d.name} 規格名稱`" placeholder="規格（例如 10顆袋裝）" maxlength="40" />
              <span class="dollar">$</span>
              <input v-model="it.price" class="input num p" :aria-label="`${it.label || d.name} 官網售價`" type="number" inputmode="numeric" min="1" step="1" placeholder="售價" />
            </div>
          </div>
          <div class="row">
            <span class="lbl">商品系列</span>
            <div class="chips" role="group" :aria-label="`${d.name} 的商品系列`">
              <button
                v-for="c in collections"
                :key="c.slug"
                type="button"
                class="chip"
                :class="{ on: d.collections.includes(c.slug) }"
                :aria-pressed="d.collections.includes(c.slug)"
                @click="toggleCollection(d, c.slug)"
              >{{ c.name }}</button>
            </div>
          </div>
          <div class="row inline">
            <label :for="`t-${d.key}`">配送溫層</label>
            <select :id="`t-${d.key}`" v-model="d.temp" class="input temp">
              <option v-for="t in RINGO.temps" :key="t" :value="t">{{ t }}</option>
            </select>
            <button v-if="drafts.length > 1" type="button" class="btn ghost sm" @click="applyAll(d)">系列與溫層套用到全部</button>
          </div>
          <p v-if="d.imported" class="warn">這個商品之前匯入過官網，再匯入會在官網多一個重複的商品。</p>
          <p v-for="x in checks.get(d.key)" :key="x" class="bad">・{{ x }}</p>
        </article>
        <p v-if="ready.length < drafts.length" class="bad">還有 {{ drafts.length - ready.length }} 個商品沒填好，這次不會匯入。</p>
        <p class="hint">匯入後<strong>直接上架</strong>。出貨日期、SEO 等其他設定請到官網後台補。</p>
      </section>

      <section v-if="results.length" class="step done" role="status">
        <h4>已在官網上架 {{ results.length }} 個商品</h4>
        <p v-for="r in results" :key="r.id">
          ・{{ r.name }}
          <a v-if="!r.id.startsWith('demo-')" :href="ringoEditUrl(r.id)" target="_blank" rel="noopener">到官網編輯 ↗</a>
          <small v-else>（示範模式，沒有寫進真的官網）</small>
        </p>
      </section>
    </template>

    <template #footer>
      <button type="button" class="btn ghost" @click="emit('close')">關閉</button>
      <button type="button" class="btn primary grow" :disabled="!!busy || !user || !ready.length" @click="run">
        {{ busy || (!user ? '請先登入官網' : ready.length ? `匯入官網（${ready.length} 個商品）` : '請勾選並填好商品') }}
      </button>
    </template>
  </BottomSheet>
</template>

<style scoped>
.step {
  margin-bottom: 18px;
}
.step h4 {
  margin: 0 0 8px;
  font-size: 1rem;
}
.step h4 small {
  margin-left: 6px;
  color: var(--muted);
  font-weight: 500;
}
.step-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.step p {
  margin: 6px 0;
  line-height: 1.5;
}
.login {
  display: grid;
  gap: 8px;
}
.who {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sm {
  min-height: 36px;
  padding: 0 12px;
  font-size: 0.88rem;
}
.bad {
  color: var(--danger);
  font-size: 0.88rem;
}
.warn {
  color: #6f4a0d;
  font-size: 0.88rem;
}
.only {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 0.88rem;
  color: var(--ink-soft);
}
.only input,
.plist input {
  width: 20px;
  height: 20px;
  accent-color: var(--primary);
}
.plist {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 40vh;
  overflow-y: auto;
  border-top: 1px solid var(--line);
}
.plist label {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 60px;
  padding: 6px 2px;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}
.plist img,
.variant img {
  flex: none;
  border-radius: 8px;
  object-fit: cover;
}
.pinfo {
  flex: 1;
  min-width: 0;
  display: grid;
}
.pinfo small {
  color: var(--muted);
  font-size: 0.82rem;
}
.price {
  flex: none;
  font-weight: 700;
}
.price.miss {
  color: var(--danger);
  font-size: 0.82rem;
}
.card {
  margin: 10px 0;
  padding: 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--card, #fff);
}
.card.invalid {
  border-color: #e3b4a8;
}
.row {
  display: grid;
  gap: 6px;
  margin-bottom: 10px;
}
.row > label,
.row .lbl {
  font-size: 0.88rem;
  font-weight: 600;
}
.row small {
  color: var(--muted);
  font-weight: 400;
}
.two {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
@media (max-width: 420px) {
  .two {
    grid-template-columns: 1fr;
  }
}
.row.inline {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.temp {
  width: auto;
  min-width: 96px;
}
textarea.input {
  resize: vertical;
  min-height: 88px;
  line-height: 1.5;
}
.variant {
  display: flex;
  align-items: center;
  gap: 8px;
}
.variant .input {
  flex: 1;
  min-width: 0;
}
.variant .p {
  flex: none;
  width: 96px;
}
.dollar {
  color: var(--muted);
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.chip {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--ink-soft);
  font: inherit;
  font-size: 0.88rem;
  cursor: pointer;
}
.chip.on {
  border-color: var(--primary);
  background: var(--primary);
  color: #fff;
}
.done {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
}
.done a {
  margin-left: 6px;
  color: var(--primary);
  font-weight: 600;
}
.grow {
  flex: 1;
}
</style>
