<script setup>
// 匯出蝦皮批次上架檔：選蝦皮下載的範本 → 勾選商品 → 產生填好的 xlsx → 上傳成功後回來標記已匯出
import { computed, ref, watch } from 'vue'
import { useAdminStore } from '../../stores/admin'
import { readTemplate, fillTemplate } from '../../lib/shopeeXlsx'
import { groupForShopee, rowsOf, SHOPEE } from '../../utils/shopee'
import { shopeeImage, markShopeeExported } from '../../services/api'
import { useToast } from '../useToast'
import BottomSheet from './BottomSheet.vue'

const props = defineProps({ open: Boolean })
const emit = defineEmits(['close'])
const store = useAdminStore()
const { toast } = useToast()

const template = ref(null) // { name, buffer, channels }
const templateError = ref('')
const picked = ref(new Set())
const onlyNew = ref(true)
const busy = ref('')
const done = ref(null) // { file, ids }

watch(
  () => props.open,
  (v) => {
    if (!v || busy.value) return
    picked.value = new Set()
    done.value = null
  },
)

async function chooseTemplate(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  templateError.value = ''
  try {
    const buffer = await file.arrayBuffer()
    const { channels } = readTemplate(buffer)
    if (!channels.some((c) => c.label === SHOPEE.channel))
      throw new Error(`範本裡沒有「${SHOPEE.channel}」，請先在蝦皮賣場開啟這個配送方式，再重新下載範本`)
    template.value = { name: file.name, buffer, channels }
  } catch (err) {
    template.value = null
    templateError.value = err.message
  }
}

const fmt = (iso) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}
// 上架中的商品，同名的排在一起；預設只看還沒匯出過的
const list = computed(() =>
  store.products
    .filter((p) => p.is_active && (!onlyNew.value || !p.shopee_exported_at || picked.value.has(p.id)))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant') || (a.spec || '').localeCompare(b.spec || '', 'zh-Hant', { numeric: true })),
)
function toggle(id) {
  const s = new Set(picked.value)
  if (!s.delete(id)) s.add(id)
  picked.value = s
}
const chosen = computed(() => store.products.filter((p) => picked.value.has(p.id)))
const check = computed(() => groupForShopee(chosen.value))
// 同名商品之前已經匯出過（這次沒勾）：再匯出會在蝦皮變成另一個重複的商品
const warnings = computed(() =>
  check.value.groups
    .filter((g) => store.products.some((p) => p.name.trim() === g.name && p.shopee_exported_at && !picked.value.has(p.id)))
    .map((g) => g.name),
)

async function generate() {
  const { groups } = check.value
  if (!template.value || !groups.length) return
  busy.value = '準備中…'
  try {
    const urls = new Map()
    const items = groups.flatMap((g) => g.items)
    for (const [i, p] of items.entries()) {
      busy.value = `轉換圖片 ${i + 1} / ${items.length}`
      urls.set(p.id, await shopeeImage(p))
    }
    const on = Object.fromEntries(template.value.channels.map((c) => [c.label, c.label === SHOPEE.channel ? '開啟' : '關閉']))
    const rows = groups.flatMap((g, i) => rowsOf(g, i + 1, (p) => urls.get(p.id))).map((r) => ({ ...r, channels: on }))
    const bytes = fillTemplate(template.value.buffer, rows)
    const d = new Date()
    const file = `蝦皮批次上架_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.xlsx`
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = file
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    done.value = { file, ids: items.map((p) => p.id), count: groups.length }
  } catch (err) {
    toast(err.message || '產生失敗，請再試一次')
  } finally {
    busy.value = ''
  }
}

async function markDone() {
  const ids = done.value.ids
  busy.value = '標記中…'
  try {
    const at = await markShopeeExported(ids)
    for (const p of store.products) if (ids.includes(p.id)) p.shopee_exported_at = at
    toast(`已標記 ${ids.length} 個商品已匯出蝦皮`)
    picked.value = new Set()
    done.value = null
  } catch {
    toast('標記失敗，請再試一次')
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <BottomSheet :open="open" title="匯出蝦皮批次上架檔" @close="emit('close')">
    <section class="step">
      <h4>1. 選擇從蝦皮下載的範本</h4>
      <label class="btn soft file">
        <input type="file" accept=".xlsx" class="sr-only" @change="chooseTemplate" />
        {{ template ? '換一個範本' : '選擇範本檔（.xlsx）' }}
      </label>
      <p v-if="template" class="ok">已選擇：{{ template.name }}</p>
      <p v-if="templateError" class="bad" role="alert">{{ templateError }}</p>
      <p class="hint">蝦皮賣家中心 → 商品 → 批次上架 → 下載「基本模板」。每次匯出前建議重新下載最新的範本。</p>
    </section>

    <section class="step">
      <div class="step-head">
        <h4>2. 勾選要上架的商品 <small class="num">已選 {{ picked.size }}</small></h4>
        <label class="only"><input v-model="onlyNew" type="checkbox" /> 只看未匯出</label>
      </div>
      <ul v-if="list.length" class="plist">
        <li v-for="p in list" :key="p.id">
          <label>
            <input type="checkbox" :checked="picked.has(p.id)" @change="toggle(p.id)" />
            <img :src="p.image_url" alt="" width="44" height="44" loading="lazy" />
            <span class="pinfo">
              <strong>{{ p.name }}</strong>
              <small>{{ p.spec || '未填規格' }}<template v-if="p.shopee_exported_at"> · {{ fmt(p.shopee_exported_at) }} 已匯出</template></small>
            </span>
            <span class="num price" :class="{ miss: !p.shopee_price }">{{ p.shopee_price ? `$${p.shopee_price.toLocaleString('en-US')}` : '未填蝦皮價' }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="hint">{{ onlyNew ? '上架中的商品都匯出過了。' : '沒有上架中的商品。' }}</p>
    </section>

    <section v-if="picked.size" class="step">
      <h4>3. 確認</h4>
      <p class="num">{{ picked.size }} 個商品 → 蝦皮 {{ check.groups.length }} 個商品（同名的合成一個，後台的規格變成蝦皮的規格選項）</p>
      <div v-if="check.problems.length" class="box bad-box">
        <strong>以下不會放進檔案，請先修正：</strong>
        <p v-for="x in check.problems" :key="x.name">・{{ x.name }}：{{ x.reason }}</p>
      </div>
      <div v-if="warnings.length" class="box warn-box">
        <strong>同名商品之前已經匯出過：</strong>
        <p v-for="n in warnings" :key="n">・{{ n }}：再匯出會在蝦皮變成另一個重複的商品，建議到蝦皮的原商品裡加規格。</p>
      </div>
      <p class="hint">
        分類 {{ SHOPEE.category }}、庫存 {{ SHOPEE.stock }}、只開「{{ SHOPEE.channel }}」；名稱與描述加上「{{ SHOPEE.suffix }}」。運費請在蝦皮的物流設定調整。
      </p>
    </section>

    <section v-if="done" class="step done" role="status">
      <h4>4. 上傳到蝦皮</h4>
      <p>已下載「{{ done.file }}」（蝦皮 {{ done.count }} 個商品）。到蝦皮的批次上架頁上傳，<strong>上傳成功後</strong>再按下面的按鈕。</p>
      <button type="button" class="btn primary" :disabled="!!busy" @click="markDone">標記這 {{ done.ids.length }} 個商品已匯出</button>
    </section>

    <template #footer>
      <button type="button" class="btn ghost" @click="emit('close')">關閉</button>
      <button type="button" class="btn primary grow" :disabled="!!busy || !template || !check.groups.length" @click="generate">
        {{ busy || (template ? `產生 xlsx（${check.groups.length} 個商品）` : '請先選擇範本') }}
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
.file {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}
.ok {
  color: var(--ok, #3f7a4a);
  font-size: 0.9rem;
}
.bad {
  color: var(--danger);
  font-size: 0.9rem;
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
  max-height: 46vh;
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
.plist img {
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
.box {
  margin: 8px 0;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  font-size: 0.88rem;
}
.box p {
  margin: 4px 0 0;
}
.bad-box {
  background: #fbe9e5;
  color: #7a2c1b;
}
.warn-box {
  background: #fbf0dc;
  color: #6f4a0d;
}
.done {
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
}
.grow {
  flex: 1;
}
</style>
