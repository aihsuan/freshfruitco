<script setup>
// 訂單列：點開看明細並變更狀態
import { computed, ref } from 'vue'
import { useAdminStore, STATUS, stockOf } from '../../stores/admin'
import { paymentLabel, PAYMENT_STATUS, PAYMENT_DEFAULTS, normalizePayments } from '../../utils/payments'
import { fullAddress } from '../../data/twDistricts'
import { updateOrderPayment, updateOrderMethod, adminCancelOrder, adminUpdateOrderItems, setMergeGroup } from '../../services/api'
import { canMerge, sameKind } from '../../utils/merge'
import BottomSheet from './BottomSheet.vue'
import QtyStepper from '../../components/QtyStepper.vue'
import { useToast } from '../useToast'
import { usePrint } from '../usePrint'
import { needsShip, shipsToOther, slotLabel } from '../../utils/shipping'
import { money } from '../../utils/format'
import AppIcon from '../../components/AppIcon.vue'

const props = defineProps({
  order: { type: Object, required: true },
  meta: { type: String, default: 'time' }, // time：顯示下單時間；items：顯示商品摘要
  quickMerge: Boolean, // 出貨日曆：合併列印按鈕放在列上，不用展開
})
const store = useAdminStore()
const { toast } = useToast()
const { state: printing, customerSignOf, slipOf, canShowAmount, printOne } = usePrint()
const open = ref(false)
const busy = ref(false)

const time = (iso) => new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })
const summary = (o) => o.items.map((i) => `${i.name} × ${i.qty}`).join('、')

// 付款狀態：現金下單時是待付款，收到款項後在這裡手動標記已付款
const payStatus = computed(() => props.order.payment_status || 'unpaid')
const payBusy = ref(false)
async function togglePaid() {
  const to = payStatus.value === 'paid' ? 'unpaid' : 'paid'
  // 合併列印的訂單一起標記
  const list = merge.value?.valid ? merge.value.members : [props.order]
  const many = list.length > 1 ? `（合併的 ${list.length} 筆一起）` : ''
  if (to === 'unpaid' && !confirm(`確定要把這筆訂單改回「待付款」嗎？${many}`)) return
  payBusy.value = true
  try {
    for (const o of list) {
      await updateOrderPayment(o.id, to)
      o.payment_status = to
    }
    toast(`${props.order.customer_name || props.order.unit}：${PAYMENT_STATUS[to].label}${many}`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    payBusy.value = false
  }
}

/* ---------- 更改付款方式 ---------- */
// LINE Pay 是線上付款，不能在後台改成或改掉；其他方式可以互換（列出該社區開啟中的，加上目前這個）
const canChangeMethod = computed(() => props.order.payment_method !== 'linepay')
const methodOptions = computed(() => {
  const c = store.communities.find((x) => x.id === props.order.community_id)
  const pm = normalizePayments(c?.payment_methods)
  return PAYMENT_DEFAULTS.filter((d) => d.id !== 'linepay' && (pm[d.id].enabled || d.id === props.order.payment_method)).map(
    (d) => ({ id: d.id, label: pm[d.id].label }),
  )
})
const methodOpen = ref(false)
const methodPick = ref('')
const methodBusy = ref(false)
function openMethod() {
  methodPick.value = props.order.payment_method
  methodOpen.value = true
}
async function saveMethod() {
  const opt = methodOptions.value.find((m) => m.id === methodPick.value)
  if (!opt || opt.id === props.order.payment_method) {
    methodOpen.value = false
    return
  }
  methodBusy.value = true
  try {
    await updateOrderMethod(props.order.id, opt.id, opt.label)
    Object.assign(props.order, { payment_method: opt.id, payment_label: opt.label })
    methodOpen.value = false
    toast(`${who()}：付款方式改為「${opt.label}」`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    methodBusy.value = false
  }
}

/* ---------- 合併列印 ---------- */
// 同一戶的訂單可以手動合併：列印時出貨單一張、代收一行，跟著較早的那天出貨；訂單與統計不變
const merge = computed(() => store.mergeOf(props.order))
const mergedWith = computed(() => (merge.value?.valid ? merge.value.members.filter((o) => o.id !== props.order.id) : []))
const movedTo = computed(() => (store.shipDate(props.order) !== props.order.delivery_date ? store.shipDate(props.order) : ''))
const md = (iso) => iso.slice(5).replace('-', '/').replace(/^0/, '')
const mergeOpen = ref(false)
const mergePick = ref(new Set())
const mergeBusy = ref(false)
const whoOf = (o) => o.unit || o.customer_name || ''
// 可以合併的：同社區（含子社區）、付款方式與狀態相同、沒出貨、不是宅配，而且還沒在同一組
const candidates = computed(() => {
  const o = props.order
  return store.orders
    .filter((x) => x.id !== o.id && canMerge(x) && sameKind(x, o) && !(merge.value && merge.value.group === x.merge_group))
    .sort((a, b) => (whoOf(b) === whoOf(o)) - (whoOf(a) === whoOf(o)) || a.delivery_date.localeCompare(b.delivery_date))
})
const showAll = ref(false)
const shownCandidates = computed(() => (showAll.value ? candidates.value : candidates.value.filter((x) => whoOf(x) === whoOf(props.order))))
function openMerge() {
  mergePick.value = new Set()
  showAll.value = !candidates.value.some((x) => whoOf(x) === whoOf(props.order))
  mergeOpen.value = true
}
function togglePick(id) {
  const s = new Set(mergePick.value)
  if (!s.delete(id)) s.add(id)
  mergePick.value = s
}
async function saveMerge() {
  const picked = candidates.value.filter((x) => mergePick.value.has(x.id))
  if (!picked.length) return
  // 已經在其他組的，整組一起併進來
  const groups = new Set([props.order, ...picked].map((x) => x.merge_group).filter(Boolean))
  const group = props.order.merge_group || picked.find((x) => x.merge_group)?.merge_group || `m${Date.now().toString(36)}`
  const list = store.orders.filter((x) => x === props.order || picked.includes(x) || (x.merge_group && groups.has(x.merge_group)))
  mergeBusy.value = true
  try {
    await setMergeGroup(list.map((x) => x.id), group)
    for (const x of list) x.merge_group = group
    mergeOpen.value = false
    const info = store.mergeOf(props.order)
    toast(`已合併 ${info.members.length} 筆，${md(info.date)} 一起出貨`)
  } catch {
    toast('合併失敗，請再試一次')
  } finally {
    mergeBusy.value = false
  }
}
async function unmerge() {
  const info = merge.value
  if (!info) return
  // 剩下一筆就整組解除
  const rest = store.orders.filter((x) => x.merge_group === info.group && x.id !== props.order.id && x.status !== 'cancelled')
  const list = rest.length < 2 ? [props.order, ...store.orders.filter((x) => x.merge_group === info.group && x !== props.order)] : [props.order]
  mergeBusy.value = true
  try {
    await setMergeGroup(list.map((x) => x.id), '')
    for (const x of list) x.merge_group = ''
    toast('已取消合併列印')
  } catch {
    toast('取消失敗，請再試一次')
  } finally {
    mergeBusy.value = false
  }
}

/* ---------- 取消訂單 ---------- */
const who = () => props.order.customer_name || props.order.unit
// 名字旁的補充：宅配＝寄送區域、辦公室＝幾點前送達、社區取貨有留姓名時＝戶別
const place = computed(() => {
  const o = props.order
  if (o.buyer_name) return o.has_recipient ? o.recipient_district : o.buyer_district
  if (!o.unit) return o.deliver_by ? `${o.deliver_by} 前送達` : ''
  if (o.sub_community) return o.customer_name ? `${o.sub_community} ${o.unit}` : o.sub_community
  return o.customer_name ? o.unit : ''
})
async function cancelOrder() {
  const paidOnline = props.order.payment_method === 'linepay' && payStatus.value === 'paid'
  const paidCash = props.order.payment_method !== 'linepay' && payStatus.value === 'paid'
  let msg = `確定要取消 ${who()} 的訂單 ${props.order.id}（${money(props.order.total)}）嗎？\n商品數量會還回可販售數量。取消後無法恢復，但會保留在客戶紀錄裡。`
  if (paidOnline) msg += `\n\n這筆已用 LINE Pay 付款，請另外到 LINE Pay 商家後台退款 ${money(props.order.total)}。`
  else if (paidCash) msg += `\n\n這筆已收現金，請記得退還住戶。`
  if (!confirm(msg)) return
  busy.value = true
  try {
    await adminCancelOrder(props.order.id)
    // 保留在資料裡（客戶紀錄看得到），各頁的列表與統計會自動排除已取消
    Object.assign(props.order, { status: 'cancelled', cancel_source: 'admin', cancelled_at: new Date().toISOString() })
    toast(`已取消 ${who()} 的訂單`)
  } catch (e) {
    toast(e.message || '取消失敗，請再試一次')
  } finally {
    busy.value = false
  }
}

/* ---------- 修改商品 ---------- */
const editOpen = ref(false)
const editLines = ref([])
const addId = ref('')
const editError = ref('')
const saving = ref(false)

const productMap = computed(() => new Map(store.products.map((p) => [String(p.id), p])))
const addable = computed(() =>
  store.products
    .filter((p) => p.is_active && !editLines.value.some((l) => l.product_id === String(p.id)))
    .map((p) => ({ ...p, price: stockOf(p, props.order.community_id).price })),
)
// 修改後總計＝商品小計＋原本運費
const editTotal = computed(() => editLines.value.reduce((s, l) => s + l.price * l.qty, 0) + (props.order.shipping_fee || 0))
// 可加到的上限：原本訂單裡的數量 + 目前剩餘可販售數量
function maxFor(line) {
  const p = productMap.value.get(line.product_id)
  const s = stockOf(p, props.order.community_id)
  if (!p || s.limit == null) return 99
  const orig = props.order.items.find((i) => String(i.product_id) === line.product_id)?.qty || 0
  return Math.min(99, orig + Math.max(0, s.left))
}

function openEdit() {
  editLines.value = props.order.items.map((i) => ({ ...i, product_id: String(i.product_id) }))
  addId.value = ''
  editError.value = ''
  editOpen.value = true
}
function incLine(l) {
  if (l.qty < maxFor(l)) l.qty++
}
function decLine(l) {
  if (l.qty > 1) l.qty--
  else editLines.value = editLines.value.filter((x) => x !== l)
}
function addLine() {
  const p = productMap.value.get(addId.value)
  if (!p) return
  editLines.value.push({ product_id: String(p.id), name: p.name, price: stockOf(p, props.order.community_id).price, qty: 1 })
  addId.value = ''
}
async function saveEdit() {
  editError.value = ''
  if (!editLines.value.length) {
    editError.value = '訂單至少要有一項商品；要整筆取消請用「取消訂單」'
    return
  }
  saving.value = true
  try {
    const r = await adminUpdateOrderItems(
      props.order.id,
      editLines.value.map((l) => ({ product_id: l.product_id, qty: l.qty })),
    )
    const diff = r.total - props.order.total
    props.order.items = r.items
    props.order.subtotal = r.subtotal ?? r.total
    props.order.total = r.total
    store.load(true) // 重新整理商品已售數量
    editOpen.value = false
    if (!diff) toast('訂單已更新')
    else if (payStatus.value === 'paid') {
      toast(diff < 0 ? `訂單已更新，需退款 ${money(-diff)}` : `訂單已更新，需向住戶補收 ${money(diff)}`)
    } else toast(`訂單已更新，金額 ${money(r.total)}`)
  } catch (e) {
    editError.value = e.message || '儲存失敗，請再試一次'
  } finally {
    saving.value = false
  }
}

const next = {
  pending: { to: 'confirmed', label: '確認訂單' },
  confirmed: { to: 'shipped', label: '標記已出貨' },
  shipped: { to: 'confirmed', label: '改回未出貨' },
}

async function advance() {
  const n = next[props.order.status]
  // 標記已出貨／改回未出貨：合併列印的訂單一起
  const joint = merge.value?.valid && (n.to === 'shipped' || props.order.status === 'shipped')
  const list = joint ? merge.value.members : [props.order]
  busy.value = true
  try {
    const r = await store.setStatus(props.order, n.to)
    for (const o of list) if (o !== props.order && o.status !== n.to) await store.setStatus(o, n.to)
    toast(`${props.order.customer_name || props.order.unit} 的訂單：${STATUS[n.to].label}${list.length > 1 ? `（合併的 ${list.length} 筆一起）` : ''}${r?.addedMonthly ? '，已加入月結客戶' : ''}`)
  } catch {
    toast('更新失敗，請再試一次')
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <li class="order" :class="{ open }">
    <div class="line">
    <button type="button" class="summary" :aria-expanded="open" @click="open = !open">
        <span class="who">
          <!-- 沒有留姓名時，以戶別當主要辨識 -->
          <strong>
            {{ order.customer_name || order.unit }}
            <span v-if="store.scope === 'all' && store.communities.length > 1" class="comm">{{ store.communityName(order.community_id) || order.community }}</span>
            <span v-if="needsShip(order)" class="comm ship">需宅配</span>
            <span v-if="merge?.valid" class="comm merged">合併列印</span>
            <span v-if="movedTo" class="comm merged">併到 {{ md(movedTo) }} 出貨</span>
          </strong>
          <small v-if="meta === 'time'" class="num">
            {{ time(order.created_at) }}{{ place ? ` · ${place}` : '' }}
            <span v-if="payStatus === 'unpaid'" class="unpaid"> · 待付款</span>
          </small>
          <small v-else>
            <span v-if="payStatus === 'unpaid'" class="unpaid">待付款 · </span>{{ place ? `${place} · ` : '' }}{{ summary(order) }}
          </small>
        </span>
        <span class="amount num">{{ money(order.total) }}</span>
        <span class="chip" :class="STATUS[order.status].tone">{{ STATUS[order.status].label }}</span>
        <AppIcon name="chevron-down" :size="18" class="caret" />
      </button>
      <button v-if="quickMerge && canMerge(order)" type="button" class="qm" :disabled="mergeBusy" :aria-label="`合併列印 ${whoOf(order)} ${order.id}`" @click="openMerge">
        <AppIcon name="copy" :size="16" />
        <span>合併</span>
      </button>
      <span v-else-if="quickMerge" class="qm-space" aria-hidden="true" />
    </div>

    <div class="detail-wrap">
      <div class="detail" :inert="!open">
        <dl>
          <div><dt>訂單編號</dt><dd class="num">{{ order.id }}</dd></div>
          <template v-if="order.buyer_name">
            <div><dt>訂購人</dt><dd>{{ order.buyer_name }}　<a class="num tel" :href="`tel:${order.buyer_phone}`">{{ order.buyer_phone }}</a></dd></div>
            <div v-if="!order.has_recipient"><dt>寄送地址</dt><dd>{{ fullAddress(order.buyer_city, order.buyer_district, order.buyer_address) }}</dd></div>
            <template v-else>
              <div><dt>訂購人地址</dt><dd>{{ fullAddress(order.buyer_city, order.buyer_district, order.buyer_address) }}</dd></div>
              <div><dt>收件人</dt><dd>{{ order.recipient_name }}　<a class="num tel" :href="`tel:${order.recipient_phone}`">{{ order.recipient_phone }}</a></dd></div>
              <div><dt>寄送地址</dt><dd>{{ fullAddress(order.recipient_city, order.recipient_district, order.recipient_address) }}</dd></div>
            </template>
            <div><dt>社區</dt><dd>{{ order.community }}</dd></div>
          </template>
          <template v-else-if="!order.unit">
            <div><dt>訂購人</dt><dd>{{ order.customer_name }}</dd></div>
            <div v-if="order.deliver_by"><dt>送達時間</dt><dd class="num">{{ order.deliver_by }} 前</dd></div>
            <div><dt>社區</dt><dd>{{ order.community }}</dd></div>
          </template>
          <template v-else>
            <div v-if="order.sub_community"><dt>社區</dt><dd>{{ order.sub_community }}<small class="muted-note">（{{ order.community }}）</small></dd></div>
            <div><dt>{{ order.sub_community ? '戶別' : '社區 / 戶別' }}</dt><dd>{{ order.sub_community ? '' : `${order.community} ` }}{{ order.unit }}</dd></div>
          </template>
          <div><dt>出貨日期</dt><dd class="num">{{ order.delivery_date }}</dd></div>
          <div>
            <dt>付款方式</dt>
            <dd>
              {{ paymentLabel(order) }}
              <button v-if="canChangeMethod" type="button" class="pay-toggle" @click="openMethod">更改</button>
            </dd>
          </div>
          <div>
            <dt>付款狀態</dt>
            <dd>
              <span class="chip" :class="PAYMENT_STATUS[payStatus].tone">{{ PAYMENT_STATUS[payStatus].label }}</span>
              <button type="button" class="pay-toggle" :disabled="payBusy" @click="togglePaid">
                {{ payStatus === 'paid' ? '改回待付款' : '標記已付款' }}
              </button>
            </dd>
          </div>
        </dl>
        <section v-if="shipsToOther(order)" class="waybill" aria-label="宅配單">
          <h4>宅配單</h4>
          <dl>
            <div v-if="order.sender_name"><dt>寄件人</dt><dd>{{ order.sender_name }}　<a class="num tel" :href="`tel:${order.sender_phone}`">{{ order.sender_phone }}</a></dd></div>
            <div><dt>收件人</dt><dd>{{ order.recipient_name }}　<a class="num tel" :href="`tel:${order.recipient_phone}`">{{ order.recipient_phone }}</a></dd></div>
            <div><dt>寄送地址</dt><dd>{{ fullAddress(order.recipient_city, order.recipient_district, order.recipient_address) }}</dd></div>
            <div v-if="order.ship_slot"><dt>希望時段</dt><dd>{{ slotLabel(order.ship_slot) }}</dd></div>
          </dl>
        </section>
        <section v-if="merge" class="merge-box" :class="{ bad: !merge.valid }" aria-label="合併列印">
          <template v-if="merge.valid">
            <h4>合併列印 <small>{{ md(merge.date) }} 一起出貨</small></h4>
            <p v-for="x in mergedWith" :key="x.id" class="num">{{ x.id }}　{{ md(x.delivery_date) }}　{{ money(x.total) }}</p>
            <p class="hint">列印時出貨單合成一張、代收合成一行；標記已出貨、已付款會一起套用。</p>
          </template>
          <template v-else>
            <h4>合併已解除</h4>
            <p class="hint">{{ merge.problem }}，現在分開列印。</p>
          </template>
          <button type="button" class="btn ghost" :disabled="mergeBusy" @click="unmerge">取消合併</button>
        </section>
        <ul class="items">
          <li v-for="i in order.items" :key="i.product_id">
            <span>{{ i.name }} × {{ i.qty }}</span>
            <span class="num">{{ money(i.price * i.qty) }}</span>
          </li>
          <li v-if="order.shipping_fee" class="fee">
            <span>運費</span>
            <span class="num">{{ money(order.shipping_fee) }}</span>
          </li>
        </ul>
        <p v-if="order.note" class="order-note"><strong>備註</strong>{{ order.note }}</p>
        <button type="button" class="btn" :class="order.status === 'shipped' ? 'ghost' : 'primary'" :disabled="busy" @click="advance">
          {{ next[order.status].label }}
        </button>
        <div class="print print-row">
          <button type="button" class="btn soft" :disabled="printing.busy" @click="printOne(slipOf(order), '出貨單')">
            <AppIcon name="printer" :size="16" /> {{ printing.busy ? '列印中…' : '列印出貨單' }}
          </button>
          <!-- 給需要知道金額的客人；寄給別人的不印金額 -->
          <button v-if="canShowAmount(order)" type="button" class="btn soft" :disabled="printing.busy" @click="printOne(slipOf(order, true), '含金額的出貨單')">含金額</button>
        </div>
        <!-- 一張訂單的簽收單（例如客人提前取貨）；整個地點的在出貨日曆印。寄給其他收件人的不用簽收單 -->
        <button v-if="!shipsToOther(order)" type="button" class="btn soft print" :disabled="printing.busy" @click="printOne(customerSignOf(order), '簽收單')">
          <AppIcon name="printer" :size="16" /> 列印簽收單
        </button>
        <button v-if="!quickMerge && canMerge(order)" type="button" class="btn soft print" :disabled="mergeBusy" @click="openMerge">
          <AppIcon name="copy" :size="16" /> 合併列印
        </button>
        <div class="sub-actions">
          <button type="button" class="btn ghost" :disabled="busy" @click="openEdit">
            <AppIcon name="box" :size="16" /> 修改商品
          </button>
          <button type="button" class="btn danger" :disabled="busy" @click="cancelOrder">
            <AppIcon name="trash" :size="16" /> 取消訂單
          </button>
        </div>
      </div>
    </div>
    <BottomSheet :open="mergeOpen" :title="`合併列印 ${whoOf(order)}`" @close="mergeOpen = false">
      <p class="hint">選要跟 {{ order.id }}（{{ md(order.delivery_date) }}）一起列印的訂單。只列出同社區、付款方式和狀態相同、還沒出貨的訂單。</p>
      <ul v-if="shownCandidates.length" class="merge-list">
        <li v-for="x in shownCandidates" :key="x.id">
          <label>
            <input type="checkbox" :checked="mergePick.has(x.id)" @change="togglePick(x.id)" />
            <span>
              <strong>{{ whoOf(x) }}</strong><small class="num">{{ x.id }}・{{ md(x.delivery_date) }} 出貨{{ x.merge_group ? '・已在其他合併' : '' }}</small>
              <small>{{ summary(x) }}</small>
            </span>
            <span class="num">{{ money(x.total) }}</span>
          </label>
        </li>
      </ul>
      <p v-else class="hint">{{ showAll ? '沒有可以合併的訂單。' : `${whoOf(order)} 沒有其他可以合併的訂單。` }}</p>
      <button v-if="!showAll && candidates.length > shownCandidates.length" type="button" class="link-more" @click="showAll = true">
        顯示同社區其他訂單（{{ candidates.length - shownCandidates.length }} 筆）
      </button>
      <template #footer>
        <button type="button" class="btn ghost" @click="mergeOpen = false">取消</button>
        <button type="button" class="btn primary" :disabled="!mergePick.size || mergeBusy" @click="saveMerge">{{ mergeBusy ? '合併中…' : mergePick.size ? `合併 ${mergePick.size + 1} 筆` : '請勾選訂單' }}</button>
      </template>
    </BottomSheet>

    <BottomSheet :open="methodOpen" :title="`更改付款方式 ${order.id}`" @close="methodOpen = false">
      <div class="method-list" role="radiogroup" aria-label="付款方式">
        <label v-for="m in methodOptions" :key="m.id" class="method" :class="{ on: methodPick === m.id }">
          <input v-model="methodPick" type="radio" :name="`pm-${order.id}`" :value="m.id" class="sr-only" />
          <span class="dot" aria-hidden="true" />
          {{ m.label }}
        </label>
      </div>
      <p class="hint">
        <template v-if="order.payment_method === 'monthly' && order.status === 'pending'">改成其他付款方式後再確認訂單，就不會加入月結客戶。</template>
        <template v-else-if="methodPick === 'monthly' && order.status === 'pending'">改成月結後，確認訂單時會自動加入月結客戶。</template>
        <template v-else>只改付款方式，付款狀態（{{ PAYMENT_STATUS[payStatus].label }}）不變。</template>
      </p>
      <template #footer>
        <button type="button" class="btn ghost" @click="methodOpen = false">取消</button>
        <button type="button" class="btn primary" :disabled="methodBusy" @click="saveMethod">{{ methodBusy ? '儲存中…' : '儲存' }}</button>
      </template>
    </BottomSheet>

    <BottomSheet :open="editOpen" :title="`修改訂單 ${order.id}`" @close="editOpen = false">
      <p class="hint edit-hint">原本的商品沿用下單時的單價；新加入的商品用目前價格。數量調整會同步更新可販售數量。</p>
      <ul class="edit-list">
        <li v-for="l in editLines" :key="l.product_id">
          <span class="e-name">
            <strong>{{ l.name }}</strong>
            <small class="num">單價 {{ money(l.price) }}</small>
          </span>
          <QtyStepper size="lg" :qty="l.qty" :label="l.name" :max="maxFor(l)" @increase="incLine(l)" @decrease="decLine(l)" />
        </li>
        <li v-if="!editLines.length" class="hint">目前沒有商品</li>
      </ul>
      <div class="add-row">
        <label :for="`add-${order.id}`" class="sr-only">加入商品</label>
        <select :id="`add-${order.id}`" v-model="addId" class="input">
          <option value="">加入其他商品…</option>
          <option v-for="p in addable" :key="p.id" :value="String(p.id)">{{ p.name }}（{{ money(p.price) }}）</option>
        </select>
        <button type="button" class="btn soft" :disabled="!addId" @click="addLine"><AppIcon name="plus" :size="16" /> 加入</button>
      </div>
      <p class="edit-total">
        <span>修改後金額</span>
        <strong class="num">{{ money(editTotal) }}</strong>
      </p>
      <p v-if="editTotal !== order.total" class="hint num">
        原本 {{ money(order.total) }}，{{ editTotal < order.total ? '少' : '多' }} {{ money(Math.abs(editTotal - order.total)) }}
        <template v-if="payStatus === 'paid'">（{{ editTotal < order.total ? '需退款給住戶' : '需向住戶補收' }}）</template>
      </p>
      <p v-if="editError" class="error" role="alert">{{ editError }}</p>
      <template #footer>
        <button type="button" class="btn ghost" @click="editOpen = false">取消</button>
        <button type="button" class="btn primary grow" :disabled="saving" @click="saveEdit">{{ saving ? '儲存中…' : '儲存修改' }}</button>
      </template>
    </BottomSheet>
  </li>
</template>

<style scoped>
.print {
  margin-top: 8px;
}
.print-row {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px;
}
.print-row .btn {
  width: 100%;
}
.sub-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 8px;
}
.sub-actions .btn {
  width: 100%;
  min-height: 40px;
  font-size: 0.9rem;
}
.edit-hint {
  margin-bottom: 12px;
}
.edit-list {
  list-style: none;
  margin: 0 0 12px;
  padding: 0;
  display: grid;
  gap: 10px;
}
.edit-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.e-name {
  display: grid;
  min-width: 0;
}
.e-name small {
  color: var(--muted);
  font-size: 0.82rem;
}
.add-row {
  display: flex;
  gap: 8px;
}
.add-row .input {
  flex: 1;
  min-width: 0;
}
.edit-total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin: 16px 0 4px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
  font-weight: 700;
}
.edit-total strong {
  font-family: var(--font-serif);
  font-size: 1.3rem;
  color: var(--primary-ink);
}
.grow {
  flex: 1;
}
.comm {
  display: inline-block;
  white-space: nowrap;
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  color: var(--ink-soft);
  font-size: 0.72rem;
  font-weight: 500;
  vertical-align: 2px;
}
.comm.merged {
  background: var(--sand-2);
  color: var(--primary-ink);
  font-weight: 700;
}
.merge-box {
  margin-top: 10px;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--sand-1);
}
.merge-box.bad {
  background: var(--warn-bg, #fbf0dc);
}
.merge-box h4 {
  margin: 0 0 6px;
  font-size: 0.95rem;
  color: var(--primary-ink);
}
.merge-box h4 small {
  margin-left: 6px;
  color: var(--muted);
  font-weight: 500;
}
.merge-box p {
  margin: 0 0 4px;
  font-size: 0.9rem;
}
.merge-box .btn {
  margin-top: 6px;
}
.merge-list {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
}
.merge-list label {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 2px;
  border-bottom: 1px solid var(--line);
  cursor: pointer;
}
.merge-list input {
  flex: none;
  width: 20px;
  height: 20px;
  accent-color: var(--primary);
}
.merge-list span:nth-child(2) {
  flex: 1;
  min-width: 0;
}
.merge-list small {
  display: block;
  color: var(--muted);
  font-size: 0.82rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.link-more {
  margin-top: 10px;
  min-height: 44px;
  color: var(--primary-ink);
  font-weight: 700;
  text-decoration: underline;
}
.comm.ship {
  background: var(--primary);
  color: #fff;
  font-weight: 700;
}
.tel {
  color: var(--primary-ink);
}
.items .fee {
  color: var(--muted);
}
.order-note {
  margin: -4px 12px 12px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--warn-bg);
  font-size: 0.88rem;
  white-space: pre-wrap;
}
.order-note strong {
  margin-right: 8px;
}
.unpaid {
  color: var(--danger);
  font-weight: 700;
}
.method-list {
  display: grid;
  gap: 8px;
  margin-bottom: 10px;
}
.method {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 52px;
  padding: 0 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--surface);
  font-weight: 600;
  cursor: pointer;
}
.method.on {
  border-color: var(--primary);
  background: var(--sand-1);
}
.method .dot {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid var(--primary);
  display: grid;
  place-items: center;
}
.method.on .dot::after {
  content: '';
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--primary);
}
.method:has(input:focus-visible) {
  outline: 3px solid rgba(166, 95, 70, 0.5);
  outline-offset: 2px;
}
.pay-toggle {
  margin-left: 6px;
  min-height: 32px;
  padding: 0 8px;
  color: var(--primary-ink);
  font-size: 0.82rem;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.line {
  display: flex;
  align-items: center;
}
.line .summary {
  flex: 1;
  min-width: 0;
}
.qm,
.qm-space {
  flex: none;
  width: 52px;
  margin-right: 8px;
}
.qm {
  display: grid;
  justify-items: center;
  gap: 2px;
  min-height: 48px;
  padding: 6px 0;
  border-radius: 12px;
  background: var(--sand-1);
  color: var(--primary-ink);
  font-size: 0.72rem;
  font-weight: 700;
}
.qm:disabled {
  opacity: 0.5;
}
.summary {
  display: grid;
  grid-template-columns: 1fr auto auto 18px;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 64px;
  padding: 10px 14px;
  text-align: left;
}
.who {
  display: grid;
  min-width: 0;
}
.who strong {
  font-weight: 700;
}
.who small {
  color: var(--muted);
  font-size: 0.82rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.amount {
  font-weight: 700;
}
.caret {
  color: var(--muted);
  transition: transform 220ms var(--ease-out);
}
.open .caret {
  transform: rotate(180deg);
}

.detail-wrap {
  display: grid;
  grid-template-rows: 0fr;
  transition: grid-template-rows 260ms var(--ease-out);
}
.open .detail-wrap {
  grid-template-rows: 1fr;
}
.detail {
  overflow: hidden;
  padding: 0 14px;
}
.open .detail {
  padding-bottom: 14px;
}
.waybill {
  margin-top: 10px;
  padding: 12px;
  border: 1.5px dashed #d9c5a9;
  border-radius: var(--radius-sm);
}
.waybill h4 {
  margin: 0 0 8px;
  color: var(--primary-ink);
  font-size: 0.95rem;
  letter-spacing: 0.08em;
}
.waybill dl {
  padding: 0;
  background: none;
}
dl {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 12px;
  border-radius: var(--radius-sm);
  background: var(--bg);
  font-size: 0.9rem;
}
dl div {
  display: flex;
  justify-content: space-between;
  gap: 12px;
}
dt {
  color: var(--muted);
}
dd {
  margin: 0;
  text-align: right;
}
.items {
  list-style: none;
  margin: 10px 0 12px;
  padding: 0 12px;
  display: grid;
  gap: 4px;
  font-size: 0.92rem;
}
.items li {
  display: flex;
  justify-content: space-between;
}
.detail .btn {
  width: 100%;
}
.muted-note {
  margin-left: 4px;
  color: var(--muted);
  font-size: 0.82rem;
}
</style>
