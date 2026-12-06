<script setup>
// 錯誤紀錄：前台客人遇到的錯誤（含下單失敗的原因），方便知道發生過什麼事
import { onMounted, ref } from 'vue'
import { fetchClientErrors, clearClientErrors } from '../../services/api'
import { useToast } from '../useToast'

const { toast } = useToast()
const list = ref([])
const loading = ref(true)
const failed = ref(false)
const showAll = ref(false)

async function load() {
  loading.value = true
  failed.value = false
  try {
    list.value = await fetchClientErrors()
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)

async function clearAll() {
  if (!confirm('確定清除全部錯誤紀錄？')) return
  try {
    await clearClientErrors()
    list.value = []
    toast('已清除錯誤紀錄')
  } catch {
    toast('清除失敗，請再試一次')
  }
}

const when = (iso) =>
  new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
// 瀏覽器型號縮短成看得懂的名稱
function device(ua) {
  if (/Line\//i.test(ua)) return 'LINE 內建瀏覽器'
  if (/iPhone|iPad/i.test(ua)) return /CriOS/i.test(ua) ? 'iPhone Chrome' : 'iPhone Safari'
  if (/Android/i.test(ua)) return 'Android'
  if (/Macintosh/i.test(ua)) return 'Mac'
  if (/Windows/i.test(ua)) return 'Windows'
  return ''
}
</script>

<template>
  <div class="panel card">
    <div class="card-head">
      <h3>錯誤紀錄 <small>（前台客人遇到的問題）</small></h3>
      <button v-if="list.length" type="button" class="btn ghost" @click="clearAll">清除</button>
    </div>
    <p v-if="loading" class="hint">載入中…</p>
    <p v-else-if="failed" class="hint">讀取失敗，請重新整理。</p>
    <p v-else-if="!list.length" class="hint">目前沒有錯誤紀錄。</p>
    <ul v-else class="errs">
      <li v-for="e in showAll ? list : list.slice(0, 8)" :key="e.id">
        <p class="e-msg">
          <span class="chip" :class="e.kind === 'order' ? 'warn' : 'muted'">{{ e.kind === 'order' ? '下單' : '錯誤' }}</span>
          {{ e.message }}
        </p>
        <p class="e-meta num">
          {{ when(e.last_at) }}<template v-if="e.count > 1"> · 共 {{ e.count }} 次</template> · {{ e.page || '/' }}
          <template v-if="device(e.user_agent)"> · {{ device(e.user_agent) }}</template>
        </p>
      </li>
    </ul>
    <button v-if="list.length > 8" type="button" class="link" @click="showAll = !showAll">
      {{ showAll ? '收合' : `顯示全部 ${list.length} 筆` }}
    </button>
    <p class="hint">只記錄錯誤訊息、頁面與瀏覽器型號，不含客人的姓名、電話等資料。保留最新 1000 筆。</p>
  </div>
</template>

<style scoped>
.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.card-head h3 small {
  font-size: 0.8rem;
  font-weight: 400;
  color: var(--muted);
}
.errs {
  list-style: none;
  margin: 8px 0;
  padding: 0;
  display: grid;
  gap: 10px;
}
.errs li {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}
.e-msg {
  margin: 0;
  font-size: 0.9rem;
  word-break: break-word;
}
.e-msg .chip {
  margin-right: 6px;
}
.e-meta {
  margin: 4px 0 0;
  font-size: 0.8rem;
  color: var(--muted);
}
.link {
  min-height: 36px;
  color: var(--primary-ink);
  font-weight: 700;
  font-size: 0.88rem;
}
</style>
