<script setup>
// 出單機設定（存在這台裝置，每台裝置各設定一次）
import { reactive, ref, watch } from 'vue'
import { getPrinter, savePrinter, validIp, testConnection, printReceipts } from '../../lib/printer'
import { pickReceipt, slipReceipt } from '../../utils/receipt'
import { useToast } from '../useToast'
import AppIcon from '../../components/AppIcon.vue'

const { toast } = useToast()
const form = reactive(getPrinter())
const busy = ref('') // connect｜print
const result = ref(null) // { ok, text }
watch(form, () => (result.value = null))

function check() {
  form.ip = form.ip.trim()
  if (validIp(form.ip)) return true
  result.value = { ok: false, text: '請輸入出單機的 IP，例如 192.168.0.100' }
  return false
}
const hint = (e) =>
  e.message !== '連不上出單機'
    ? e.message
    : `連不上出單機。請確認出單機有開機、這台裝置連著店裡的網路${form.https ? '，而且已經信任出單機的憑證' : '；電腦請在瀏覽器詢問時允許存取區域網路'}。`

async function connect() {
  if (!check()) return
  busy.value = 'connect'
  try {
    await testConnection({ ...form })
    savePrinter(form)
    result.value = { ok: true, text: '已連上出單機，設定已儲存在這台裝置。' }
  } catch (e) {
    result.value = { ok: false, text: hint(e) }
  } finally {
    busy.value = ''
  }
}

// 測試單：第 1 張看對齊與字體，第 2、3 張是實際單據的樣子
const samples = () => {
  const items = [
    { name: '青森富士蜜蘋果#40', spec: '8入裝', qty: 2 },
    { name: '紐西蘭大嘴巴櫻桃30mm', spec: '2公斤', qty: 1 },
    { name: '旗山帝王芭樂', spec: '4入裝', qty: 12 },
  ]
  return [
    [
      { text: '列印測試', bold: true, w: 2, h: 2 },
      { text: '下面兩行數字的右邊要完整：' },
      { text: '123456789012345678901234567890' },
      { text: '12345678901234567890123456789012' },
      { rule: 'medium' },
      { text: '一般字 A8-2 陳經理' },
      { text: '粗體字 A8-2 陳經理', bold: true },
      { text: '加高 14:30 前送達', bold: true, h: 2 },
      { text: '放大 A8-2', bold: true, w: 2, h: 2 },
      { text: '3倍A8', bold: true, w: 3, h: 3 },
    ],
    pickReceipt({ date: '12/12（六）', scope: '測試社區', orders: 3, items: items.map((i) => ({ ...i, prices: [{ price: 320, qty: i.qty }] })) }),
    slipReceipt({
      place: '陸府原森',
      to: 'A8-2',
      by: '14:30',
      items,
      note: '測試單，請放管理室',
      date: '12/12',
      id: 'lu001111',
    }),
  ]
}
async function printTest() {
  if (!check()) return
  busy.value = 'print'
  result.value = null
  try {
    await printReceipts(samples(), { printer: { ...form } })
    savePrinter(form)
    result.value = { ok: true, text: '已送出 3 張測試單，請確認內容完整、每張有分開裁切。' }
    toast('測試單已送出')
  } catch (e) {
    result.value = { ok: false, text: `${e.printed ? `印了 ${e.printed} 張後中斷：` : ''}${hint(e)}` }
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <div class="panel card printer">
    <h3>出單機 <small>（只套用在這台裝置）</small></h3>
    <div class="field">
      <label for="pr-ip">出單機 IP</label>
      <input id="pr-ip" v-model="form.ip" class="input num" inputmode="decimal" autocomplete="off" placeholder="例 192.168.0.100" />
      <p class="hint">和 VisionPOS 出單機設定裡的 IP 相同。</p>
    </div>
    <div class="row">
      <div>
        <strong>使用 HTTPS 連線</strong>
        <p class="hint">iPhone 必須打開，而且要先信任出單機的憑證；電腦先維持關閉，連不上再試。</p>
      </div>
      <button type="button" role="switch" class="switch" :aria-checked="form.https" aria-label="使用 HTTPS 連線" @click="form.https = !form.https" />
    </div>
    <div class="acts">
      <button type="button" class="btn soft" :disabled="!!busy" @click="connect">{{ busy === 'connect' ? '連線中…' : '測試連線' }}</button>
      <button type="button" class="btn primary" :disabled="!!busy" @click="printTest"><AppIcon name="receipt" :size="18" /> {{ busy === 'print' ? '列印中…' : '印測試單' }}</button>
    </div>
    <p v-if="result" class="result" :class="{ ok: result.ok }" role="status">{{ result.text }}</p>
  </div>
</template>

<style scoped>
h3 small {
  font-size: 0.8rem;
  font-weight: 400;
  color: var(--muted);
}
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 16px;
}
.row .hint {
  margin: 2px 0 0;
}
.row .switch {
  flex: none;
}
.acts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.acts .btn {
  padding-inline: 10px;
}
.result {
  margin: 12px 0 0;
  font-size: 0.9rem;
  line-height: 1.6;
  color: var(--danger);
}
.result.ok {
  color: #2f6b3a;
}
</style>
