<script setup>
// 月結客戶：名單管理、各客戶某月的月結訂單（已付／未結）、一鍵結清、複製對帳單
import { computed, reactive, ref, watch } from 'vue'
import { useAdminStore, sumTotal } from '../../stores/admin'
import { pad } from '../../data/demoDb'
import {
  fetchMonthlyCustomers,
  saveMonthlyCustomer,
  deleteMonthlyCustomer,
  markOrdersPaid,
  monthlyNorm,
} from '../../services/api'
import { useToast } from '../useToast'
import { money } from '../../utils/format'
import AppIcon from '../../components/AppIcon.vue'
import BottomSheet from './BottomSheet.vue'

const store = useAdminStore()
const { toast } = useToast()
const now = new Date()
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
const month = ref(ym(now))
const months = Array.from({ length: 12 }, (_, i) => {
  const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
  return { value: ym(d), label: `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` }
})
// 選更早的月份時補載那個月的訂單（還沒結清的月結訂單一開始就全部載入了）
watch(
  [month, () => store.loadedFrom],
  ([m]) => {
    const [y, mo] = m.split('-').map(Number)
    store.ensureFrom(new Date(y, mo - 1, 1))
  },
  { immediate: true },
)
const monthLabel = computed(() => months.find((m) => m.value === month.value)?.label || month.value)

const community = computed(() => store.current)
// 名單用來比對的欄位，依社區的訂購格式
const form = computed(() => community.value?.order_form || 'unit')
const keyLabel = computed(() => ({ office: '訂購人', delivery: '訂購人電話', unit: '戶別' })[form.value])
const keyHolder = computed(() => ({ office: '例 陳經理', delivery: '例 0912345678', unit: '例 A8 或 A8-2' })[form.value])
const monthlyOn = computed(() => community.value?.payment_methods?.monthly?.enabled)

const members = ref([])
const loading = ref(false)
const loadError = ref('')
async function load() {
  members.value = []
  if (!community.value) return
  loading.value = true
  loadError.value = ''
  try {
    members.value = await fetchMonthlyCustomers(community.value.id)
  } catch {
    loadError.value = '名單載入失敗，請重新整理'
  } finally {
    loading.value = false
  }
}
watch(() => community.value?.id, load, { immediate: true })

// 訂單屬於誰：與資料庫下單時的比對方式相同
const orderKey = (o) => monthlyNorm(o.buyer_phone || o.unit || o.customer_name)
const monthOf = (o) => ym(new Date(o.created_at))

// 每位客戶：本期（選的月份）訂單＋之前月份還沒結清的（前期未結，會一直累積到結清為止）
// 逾期＝上個月以前的訂單還沒結清（以今天的月份判斷）
const thisMonth = ym(now)
const monthName = (v) => `${Number(v.slice(5))} 月`
const unpaidOf = (list) => list.filter((o) => o.payment_status !== 'paid')
const rows = computed(() => {
  const all = store.scopedOrders.filter((o) => o.payment_method === 'monthly')
  return members.value
    .map((m) => {
      const k = monthlyNorm(m.match_key)
      const mine = all.filter((o) => orderKey(o) === k).sort((a, b) => a.created_at.localeCompare(b.created_at))
      const period = mine.filter((o) => monthOf(o) === month.value)
      const prevOrders = unpaidOf(mine.filter((o) => monthOf(o) < month.value))
      const periodUnpaid = unpaidOf(period)
      const overdueOrders = unpaidOf(mine.filter((o) => monthOf(o) < thisMonth))
      return {
        ...m,
        orders: period,
        prevOrders,
        unpaidOrders: [...prevOrders, ...periodUnpaid],
        count: period.length,
        periodTotal: sumTotal(period),
        paid: sumTotal(period) - sumTotal(periodUnpaid),
        prevDue: sumTotal(prevOrders),
        unpaid: sumTotal(prevOrders) + sumTotal(periodUnpaid),
        overdueSince: overdueOrders.length ? monthOf(overdueOrders[0]) : '',
        overdueAmount: sumTotal(overdueOrders),
      }
    })
    .sort(
      (a, b) =>
        !!b.overdueSince - !!a.overdueSince || b.unpaid - a.unpaid || b.count - a.count || a.match_key.localeCompare(b.match_key, 'zh-Hant'),
    )
})
const totals = computed(() => ({
  all: rows.value.reduce((n, r) => n + r.periodTotal, 0),
  unpaid: rows.value.reduce((n, r) => n + r.unpaid, 0),
  paid: rows.value.reduce((n, r) => n + r.paid, 0),
}))
const overdue = computed(() => rows.value.filter((r) => r.overdueSince))

const openKey = ref('')

/* ---------- 新增／編輯名單 ---------- */
const editOpen = ref(false)
const edit = reactive({ id: '', match_key: '', company: '', phone: '', note: '' })
const editError = ref('')
const saving = ref(false)
function openEdit(m = null) {
  Object.assign(edit, { id: m?.id || '', match_key: m?.match_key || '', company: m?.company || '', phone: m?.phone || '', note: m?.note || '' })
  editError.value = ''
  editOpen.value = true
}
async function saveEdit() {
  if (!edit.match_key.trim()) {
    editError.value = `請輸入${keyLabel.value}`
    return
  }
  saving.value = true
  editError.value = ''
  try {
    await saveMonthlyCustomer({ ...edit, id: edit.id || undefined, community_id: community.value.id })
    editOpen.value = false
    toast(edit.id ? '已更新月結客戶' : '已加入月結名單')
    await load()
  } catch (e) {
    editError.value = e.message || '儲存失敗，請再試一次'
  } finally {
    saving.value = false
  }
}
async function removeEdit() {
  if (!confirm(`確定把「${edit.match_key}」移出月結名單？已下的訂單不受影響。`)) return
  saving.value = true
  try {
    await deleteMonthlyCustomer(edit.id)
    editOpen.value = false
    toast('已移出月結名單')
    await load()
  } catch (e) {
    editError.value = e.message || '刪除失敗，請再試一次'
  } finally {
    saving.value = false
  }
}

/* ---------- 一鍵結清 ---------- */
const settle = ref(null)
const settling = ref(false)
async function doSettle() {
  const r = settle.value
  settling.value = true
  try {
    const ids = r.unpaidOrders.map((o) => o.id)
    await markOrdersPaid(ids)
    const at = new Date().toISOString()
    for (const o of store.orders) if (ids.includes(o.id)) Object.assign(o, { payment_status: 'paid', paid_at: at })
    toast(`${r.match_key}：已結清 ${money(r.unpaid)}`)
    settle.value = null
  } catch {
    toast('標記失敗，請再試一次')
  } finally {
    settling.value = false
  }
}

/* ---------- 對帳單 ---------- */
const md = (iso) => {
  const d = new Date(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}
// 下載 CSV 對帳單（Excel 可直接開啟）：表頭資訊＋當月銷貨明細（每項商品一列）＋應收帳款。免開發票，不含稅額
const ymd = (iso) => new Date(iso).toLocaleDateString('sv-SE').replaceAll('-', '/')
function csvCell(v) {
  let t = String(v ?? '')
  // 客人輸入的文字開頭是 = + - @ 時，Excel 會當成公式，前面加 ' 避免
  if (/^[=+\-@]/.test(t)) t = "'" + t
  return /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t
}
// 電話等開頭是 0 的數字，Excel 會吃掉 0，用 ="..." 保留成文字
const csvText = (v) => ({ raw: v ? `="${String(v).replaceAll('"', '')}"` : '' })
// 一位客戶的對帳單內容（CSV 用）
function statementRows(r) {
  const [y, m] = month.value.split('-').map(Number)
  const ymCode = `${y}${String(m).padStart(2, '0')}`
  const closeDay = `${y}/${String(m).padStart(2, '0')}/${new Date(y, m, 0).getDate()}`
  const line = (o, st) => {
    const out = o.items.map((i) => [o.id, ymd(o.created_at), i.name, i.qty, i.price, i.price * i.qty, st])
    if (o.shipping_fee) out.push([o.id, ymd(o.created_at), '運費', 1, o.shipping_fee, o.shipping_fee, st])
    return out
  }
  const head = ['訂單編號', '日期', '產品敘述', '數量', '單價', '金額', '付款狀態']
  const rows = [
    ['月結對帳單編號', `${ymCode}-${r.match_key}`, '對帳月份', csvText(ymCode), '結帳日', closeDay],
    ['客戶名稱', r.match_key, '聯絡電話', csvText(r.phone), '公司或部門', r.company],
    ['社區', community.value.name, '', '', '', ''],
    [],
  ]
  if (r.prevOrders.length) {
    rows.push(['前期未結明細'], head)
    for (const o of r.prevOrders) rows.push(...line(o, '前期未結'))
    rows.push([])
  }
  rows.push(['當月銷貨明細'], head)
  for (const o of r.orders) rows.push(...line(o, o.payment_status === 'paid' ? '已付' : '未結'))
  rows.push([])
  if (r.prevDue) rows.push(['', '', '', '', '前期未結', r.prevDue])
  rows.push(['', '', '', '', '本期金額', r.periodTotal], ['', '', '', '', '本期已付', r.paid], ['', '', '', '', '應收帳款', r.unpaid])
  return rows
}
const toCsv = (rows) => rows.map((row) => row.map((v) => (v && typeof v === 'object' ? v.raw : csvCell(v))).join(',')).join('\r\n')
function saveCsv(text, name) {
  // 開頭加 BOM，Excel 才會用 UTF-8 正確顯示中文
  const blob = new Blob(['\ufeff' + text], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
const ymCodeOf = () => month.value.replace('-', '')
function downloadCsv(r) {
  saveCsv(toCsv(statementRows(r)), `月結對帳單_${ymCodeOf()}_${r.match_key}.csv`)
  toast('已下載對帳單 CSV')
}
// 月底一次下載：最上面是總表，接著每位客戶的對帳單（只含本期有訂單或還有未結的客戶）
function downloadAll() {
  const list = rows.value.filter((r) => r.count || r.unpaid)
  if (!list.length) {
    toast(`${monthLabel.value}沒有需要對帳的客戶`)
    return
  }
  const sum = (k) => list.reduce((n, r) => n + r[k], 0)
  const out = [
    [`${community.value.name} 月結總表`, '', '對帳月份', csvText(ymCodeOf())],
    ['客戶名稱', '公司或部門', '聯絡電話', '前期未結', '本期金額', '本期已付', '應收帳款', '逾期'],
    ...list.map((r) => [
      r.match_key,
      r.company,
      csvText(r.phone),
      r.prevDue,
      r.periodTotal,
      r.paid,
      r.unpaid,
      r.overdueSince ? `${monthName(r.overdueSince)}起未結` : '',
    ]),
    ['合計', '', '', sum('prevDue'), sum('periodTotal'), sum('paid'), sum('unpaid')],
  ]
  for (const r of list) out.push([], [], ...statementRows(r))
  saveCsv(toCsv(out), `月結對帳單_${ymCodeOf()}_${community.value.name}_全部.csv`)
  toast(`已下載 ${list.length} 位客戶的對帳單`)
}

async function copyStatement(r) {
  const who = `${r.match_key}${r.company ? `（${r.company}）` : ''}`
  const lines = [
    `【${community.value.name} 月結對帳單】`,
    `客戶：${who}`,
    `期間：${monthLabel.value}`,
    ...(r.prevOrders.length
      ? [
          '－－ 前期未結 －－',
          ...r.prevOrders.map((o) => `${md(o.created_at)} ${o.id}　${o.items.map((i) => `${i.name}×${i.qty}`).join('、')}　${money(o.total)}`),
        ]
      : []),
    '－－ 本期 －－',
    ...r.orders.map(
      (o) =>
        `${md(o.created_at)} ${o.id}　${o.items.map((i) => `${i.name}×${i.qty}`).join('、')}　${money(o.total)}${o.payment_status === 'paid' ? '（已付）' : ''}`,
    ),
    '－－－－－－－－',
    `本期 ${r.count} 筆，合計 ${money(r.periodTotal)}${r.paid ? `，已付 ${money(r.paid)}` : ''}`,
    ...(r.prevDue ? [`前期未結 ${money(r.prevDue)}`] : []),
    `應付總額 ${money(r.unpaid)}`,
  ]
  try {
    await navigator.clipboard.writeText(lines.join('\n'))
    toast('已複製對帳單，可以貼到 LINE')
  } catch {
    toast('複製失敗，請再試一次')
  }
}
</script>

<template>
  <div>
    <p v-if="!community" class="panel empty pick-hint">請先在上方「社區」選擇一個社區，再管理它的月結客戶。</p>

    <template v-else>
      <p v-if="!monthlyOn" class="notice">
        <AppIcon name="info" :size="18" />
        <span>{{ community.name }} 的「月結」付款目前沒有開啟，客人在前台看不到月結。可到「團購設定 → 付款方式」開啟。</span>
      </p>

      <p v-if="overdue.length" class="notice overdue" role="status">
        <AppIcon name="clock" :size="18" />
        <span>
          <strong>{{ overdue.length }} 位客戶有上個月以前的款項還沒結清</strong>，共 {{ money(overdue.reduce((n, r) => n + r.overdueAmount, 0)) }}：
          {{ overdue.map((r) => `${r.match_key}（${monthName(r.overdueSince)}起）`).join('、') }}
        </span>
      </p>

      <div class="filters">
        <label for="mm" class="sr-only">月份</label>
        <select id="mm" v-model="month" class="input month">
          <option v-for="m in months" :key="m.value" :value="m.value">{{ m.label }}</option>
        </select>
        <button type="button" class="btn soft" @click="downloadAll"><AppIcon name="upload" :size="16" class="dl" /> 下載全部</button>
        <button type="button" class="btn primary add" @click="openEdit()"><AppIcon name="plus" :size="18" /> 新增月結客戶</button>
      </div>

      <div class="stats three">
        <div class="stat soft">
          <p class="k">本月月結</p>
          <p class="v num">{{ money(totals.all) }}</p>
        </div>
        <div class="stat soft">
          <p class="k">應收（含前期）</p>
          <p class="v num due">{{ money(totals.unpaid) }}</p>
        </div>
        <div class="stat soft">
          <p class="k">本月已結清</p>
          <p class="v num">{{ money(totals.paid) }}</p>
        </div>
      </div>

      <div class="panel">
        <div class="thead" aria-hidden="true">
          <span>{{ keyLabel }}</span><span class="r">本期</span><span class="r">應收</span>
        </div>
        <p v-if="loading" class="empty">載入中…</p>
        <p v-else-if="loadError" class="empty">{{ loadError }}</p>
        <ul v-else-if="rows.length" class="rows">
          <li v-for="r in rows" :key="r.id" :class="{ open: openKey === r.id }">
            <button type="button" class="row" :aria-expanded="openKey === r.id" @click="openKey = openKey === r.id ? '' : r.id">
              <span class="who">
                <strong>{{ r.match_key }}</strong>
                <small v-if="r.company || r.phone">{{ [r.company, r.phone].filter(Boolean).join(' · ') }}</small>
                <small v-if="r.overdueSince" class="late">逾期・{{ monthName(r.overdueSince) }}起未結</small>
              </span>
              <span class="r num">{{ r.count }} 筆</span>
              <span class="r num strong" :class="{ due: r.unpaid > 0 }">{{ r.unpaid ? money(r.unpaid) : '—' }}</span>
            </button>
            <div v-if="openKey === r.id" class="m-detail">
              <p v-if="r.note" class="note">備註：{{ r.note }}</p>
              <template v-if="r.prevOrders.length">
                <p class="m-label">前期未結</p>
                <ul class="m-orders">
                  <li v-for="o in r.prevOrders" :key="o.id">
                    <span class="num">{{ md(o.created_at) }}</span>
                    <span class="o-items">{{ o.items.map((i) => `${i.name}×${i.qty}`).join('、') }}</span>
                    <span class="num">{{ money(o.total) }}</span>
                    <span class="chip warn">未結</span>
                  </li>
                </ul>
                <p class="m-label">本期（{{ monthLabel }}）</p>
              </template>
              <ul v-if="r.orders.length" class="m-orders">
                <li v-for="o in r.orders" :key="o.id">
                  <span class="num">{{ md(o.created_at) }}</span>
                  <span class="o-items">{{ o.items.map((i) => `${i.name}×${i.qty}`).join('、') }}</span>
                  <span class="num">{{ money(o.total) }}</span>
                  <span class="chip" :class="o.payment_status === 'paid' ? 'ok' : 'warn'">{{ o.payment_status === 'paid' ? '已付' : '未結' }}</span>
                </li>
              </ul>
              <p v-else class="hint">{{ monthLabel }}沒有月結訂單。</p>
              <p class="m-sum num">
                <template v-if="r.prevDue">前期未結 {{ money(r.prevDue) }}　</template>本期已付 {{ money(r.paid) }}　應收
                <strong :class="{ due: r.unpaid > 0 }">{{ money(r.unpaid) }}</strong>
              </p>
              <div class="m-actions">
                <button type="button" class="btn soft" :disabled="!r.count && !r.unpaid" @click="copyStatement(r)"><AppIcon name="copy" :size="16" /> 複製對帳單</button>
                <button type="button" class="btn soft" :disabled="!r.count && !r.unpaid" @click="downloadCsv(r)"><AppIcon name="upload" :size="16" class="dl" /> 下載 CSV</button>
                <button type="button" class="btn primary" :disabled="!r.unpaid" @click="settle = r"><AppIcon name="check" :size="16" /> 標記已結清</button>
                <button type="button" class="btn ghost" @click="openEdit(r)">編輯資料</button>
              </div>
            </div>
          </li>
        </ul>
        <p v-else class="empty">還沒有月結客戶。客人選月結下單、你確認訂單後會自動加入，也可以按「新增月結客戶」手動加。</p>
      </div>
      <p class="hint foot">
        月結訂單依{{ keyLabel }}歸到客戶（忽略空白、大小寫{{ form === 'delivery' ? '、橫線' : '' }}）。確認月結訂單時，不在名單上的客戶會自動加入。
      </p>
    </template>

    <BottomSheet :open="editOpen" :title="edit.id ? '編輯月結客戶' : '新增月結客戶'" @close="editOpen = false">
      <div class="field">
        <label for="mk" class="label">{{ keyLabel }}<span class="req">（用來歸戶月結訂單）</span></label>
        <input id="mk" v-model="edit.match_key" class="input" :class="{ invalid: editError && !edit.match_key.trim() }" :placeholder="keyHolder" maxlength="40" />
      </div>
      <div class="field">
        <label for="mc" class="label">公司或部門</label>
        <input id="mc" v-model="edit.company" class="input" placeholder="選填" maxlength="40" />
      </div>
      <div class="field">
        <label for="mp" class="label">聯絡電話</label>
        <input id="mp" v-model="edit.phone" class="input num" type="tel" inputmode="tel" placeholder="選填" maxlength="20" />
      </div>
      <div class="field">
        <label for="mn" class="label">備註</label>
        <input id="mn" v-model="edit.note" class="input" placeholder="例：每月 5 號對帳" maxlength="100" />
      </div>
      <p v-if="editError" class="error" role="alert">{{ editError }}</p>
      <template #footer>
        <button v-if="edit.id" type="button" class="btn danger" :disabled="saving" @click="removeEdit">移出名單</button>
        <button type="button" class="btn ghost" @click="editOpen = false">取消</button>
        <button type="button" class="btn primary" :disabled="saving" @click="saveEdit">{{ saving ? '儲存中…' : '儲存' }}</button>
      </template>
    </BottomSheet>

    <BottomSheet :open="!!settle" title="標記已結清" @close="settle = null">
      <p v-if="settle" class="settle-text">
        把 <strong>{{ settle.match_key }}</strong> 截至{{ monthLabel }}的 <strong class="num">{{ settle.unpaidOrders.length }}</strong> 筆未結訂單（含前期），共
        <strong class="num">{{ money(settle.unpaid) }}</strong>，全部標記為「已付款」？
      </p>
      <p class="hint">之後如需更正，可到訂單裡個別改回待付款。</p>
      <template #footer>
        <button type="button" class="btn ghost" @click="settle = null">取消</button>
        <button type="button" class="btn primary" :disabled="settling" @click="doSettle">{{ settling ? '處理中…' : '確認結清' }}</button>
      </template>
    </BottomSheet>
  </div>
</template>

<style scoped>
.pick-hint {
  padding: 28px 16px;
}
.notice {
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: #fdf1e2;
  color: #7a4a14;
  font-size: 0.88rem;
}
.notice :deep(svg) {
  flex: none;
  margin-top: 2px;
}
.notice.overdue {
  background: #fde8e4;
  color: #8a2a1e;
}
.late {
  color: var(--danger) !important;
  font-weight: 700;
}
.m-label {
  margin: 4px 0 6px;
  font-size: 0.82rem;
  font-weight: 700;
  color: var(--muted);
}
.filters {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 14px;
}
.month {
  width: auto;
  border-radius: var(--radius-pill);
}
.add {
  margin-left: auto;
}
.stats.three {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-bottom: 14px;
}
.stat.soft {
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.stat.soft .v {
  font-size: 1.25rem;
}
.due {
  color: var(--danger);
}
.thead,
.row {
  display: grid;
  grid-template-columns: 1fr 64px 96px;
  gap: 8px;
  align-items: center;
  padding: 0 14px;
}
.thead {
  min-height: 40px;
  font-size: 0.82rem;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}
.row {
  width: 100%;
  min-height: 60px;
  text-align: left;
  transition: background-color 160ms;
}
.row:hover {
  background: rgba(237, 228, 214, 0.5);
}
li.open > .row {
  background: var(--sand-1);
}
.who {
  display: grid;
}
.who small {
  font-size: 0.82rem;
  color: var(--muted);
}
.r {
  text-align: right;
}
.strong {
  font-weight: 700;
}
.m-detail {
  padding: 10px 14px 16px;
  background: rgba(237, 228, 214, 0.35);
}
.note {
  margin: 0 0 8px;
  font-size: 0.88rem;
  color: var(--ink-soft);
}
.m-orders {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
}
.m-orders li {
  display: grid;
  grid-template-columns: 44px 1fr auto auto;
  gap: 8px;
  align-items: center;
  font-size: 0.9rem;
}
.o-items {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-soft);
}
.m-sum {
  margin: 12px 0 10px;
  text-align: right;
  font-size: 0.92rem;
}
.m-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  justify-content: flex-end;
}
.dl {
  rotate: 180deg;
}
.foot {
  margin-top: 10px;
}
.req {
  font-weight: 400;
  color: var(--muted);
  font-size: 0.82rem;
}
.settle-text {
  margin: 0 0 8px;
  line-height: 1.7;
}
@media (max-width: 420px) {
  .filters {
    flex-wrap: wrap;
  }
  .add {
    margin-left: 0;
    width: 100%;
  }
}
</style>
