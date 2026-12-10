<script setup>
// 商品種類管理：新增、改名、其他寫法（自動判斷用）、刪除，以及把還沒設定的商品依名稱帶入
import { computed, ref } from 'vue'
import { useAdminStore } from '../../stores/admin'
import { saveKind, deleteKind, saveProduct } from '../../services/api'
import { guessKind } from '../../utils/kinds'
import { useToast } from '../useToast'
import AppIcon from '../../components/AppIcon.vue'

const store = useAdminStore()
const { toast } = useToast()
const busy = ref(false)
const newName = ref('')

const usage = computed(() => {
  const m = {}
  for (const p of store.products) if (p.kind) m[p.kind] = (m[p.kind] || 0) + 1
  return m
})
const unset = computed(() => store.products.filter((p) => !p.kind))
const matches = computed(() => unset.value.map((p) => ({ p, kind: guessKind(p.name, store.kinds) })).filter((x) => x.kind))

async function add() {
  const name = newName.value.trim()
  if (!name) return
  busy.value = true
  try {
    store.kinds.push(await saveKind({ name, sort_order: store.kinds.length }))
    newName.value = ''
    toast(`已新增種類「${name}」`)
  } catch (e) {
    toast(e.message || '新增失敗')
  } finally {
    busy.value = false
  }
}

async function update(k, field, e) {
  const v = e.target.value.trim()
  if (v === (k[field] || '')) return
  if (field === 'name' && !v) {
    e.target.value = k.name
    return toast('種類名稱不能空白')
  }
  try {
    await saveKind({ id: k.id, [field]: v })
    k[field] = v
    toast('種類已更新')
  } catch (err) {
    e.target.value = k[field] || ''
    toast(err.message || '更新失敗')
  }
}

async function remove(k) {
  const n = usage.value[k.id] || 0
  if (!confirm(n ? `「${k.name}」有 ${n} 個商品，刪除後會變成未設定種類。確定刪除？` : `確定刪除種類「${k.name}」？`)) return
  try {
    await deleteKind(k.id)
    store.kinds = store.kinds.filter((x) => x.id !== k.id)
    store.products.forEach((p) => p.kind === k.id && (p.kind = null))
    toast('種類已刪除')
  } catch {
    toast('刪除失敗，請再試一次')
  }
}

async function fillUnset() {
  busy.value = true
  const list = matches.value
  try {
    for (const { p, kind } of list) {
      await saveProduct({ id: p.id, kind })
      p.kind = kind
    }
    toast(`已帶入 ${list.length} 個商品的種類`)
  } catch {
    toast('部分商品更新失敗，請再試一次')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <p class="hint top">用來統計客戶喜好與毛利，前台不會顯示。「其他寫法」用、分開，商品名稱包含這些字就會自動帶入。</p>
  <div v-if="unset.length" class="unset">
    <span>{{ unset.length }} 個商品還沒設定種類</span>
    <button v-if="matches.length" type="button" class="btn soft" :disabled="busy" @click="fillUnset">依名稱帶入 {{ matches.length }} 個</button>
  </div>
  <ul class="kinds">
    <li v-for="k in store.kinds" :key="k.id">
      <label :for="`kn-${k.id}`" class="sr-only">種類名稱</label>
      <input :id="`kn-${k.id}`" class="input name" :value="k.name" maxlength="12" @change="update(k, 'name', $event)" />
      <label :for="`kw-${k.id}`" class="sr-only">{{ k.name }}的其他寫法</label>
      <input :id="`kw-${k.id}`" class="input" :value="k.keywords" maxlength="60" placeholder="其他寫法" @change="update(k, 'keywords', $event)" />
      <span class="count num">{{ usage[k.id] || 0 }} 項</span>
      <button type="button" class="del" :aria-label="`刪除 ${k.name}`" @click="remove(k)"><AppIcon name="trash" :size="18" /></button>
    </li>
  </ul>
  <form class="add" @submit.prevent="add">
    <label for="kind-new" class="sr-only">新種類名稱</label>
    <input id="kind-new" v-model="newName" class="input" maxlength="12" placeholder="新種類，例如：水蜜桃" />
    <button type="submit" class="btn soft" :disabled="!newName.trim() || busy"><AppIcon name="plus" :size="18" /> 新增</button>
  </form>
</template>

<style scoped>
.top {
  margin: 0 0 12px;
}
.unset {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
  font-size: 0.9rem;
}
.kinds {
  list-style: none;
  margin: 0 0 14px;
  padding: 0;
  display: grid;
  gap: 8px;
}
.kinds li {
  display: grid;
  grid-template-columns: 5.6em 1fr auto 40px;
  align-items: center;
  gap: 8px;
}
.kinds .input {
  min-width: 0;
  padding-inline: 10px;
}
.kinds .name {
  font-weight: 600;
}
.count {
  font-size: 0.82rem;
  color: var(--muted);
}
.del {
  display: grid;
  place-items: center;
  height: 44px;
  color: var(--danger);
}
.add {
  display: flex;
  gap: 8px;
}
.add .input {
  flex: 1;
  min-width: 0;
}
</style>
