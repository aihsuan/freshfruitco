// 抓貨清單與出貨單的列印：把訂單轉成單據，依序送到出單機
// 狀態放在模組層級：整個後台同一時間只會有一批在印
import { reactive } from 'vue'
import { useAdminStore, customerKey } from '../stores/admin'
import { fullAddress } from '../data/twDistricts'
import { pickReceipt, slipReceipt } from '../utils/receipt'
import { getPrinter, missingChars, printReceipts } from '../lib/printer'
import { useToast } from './useToast'

const state = reactive({ busy: false, done: 0, total: 0, stop: false })

export const NO_PRINTER = '請先到「團購設定」最下方設定出單機'
const printError = (e) => (e.message === '連不上出單機' ? '連不上出單機，請確認已開機、這台裝置連著店裡的網路' : e.message)

const md = (iso) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${m}/${d}`
}
const mdw = (iso) => `${md(iso)}（${'日一二三四五六'[new Date(`${iso}T00:00`).getDay()]}）`

export function usePrint() {
  const store = useAdminStore()
  const { toast } = useToast()

  // 同一天出貨的抓貨清單；demand：[{ name, spec, qty }]
  const pickOf = (date, orders, demand) =>
    pickReceipt({
      date: mdw(date),
      scope: store.scope === 'all' ? '全部社區' : store.current?.name || '',
      orders: orders.length,
      items: demand,
    })

  // 一張訂單的出貨單
  function slipOf(o) {
    const specs = new Map(store.products.map((p) => [p.id, p.spec]))
    const same = store.orders.filter(
      (x) => x.status !== 'cancelled' && x.delivery_date === o.delivery_date && customerKey(x) === customerKey(o),
    )
    const community = store.communityName(o.community_id) || o.community
    const r = o.has_recipient ? 'recipient' : 'buyer'
    const to = o.buyer_name
      ? { place: '宅配', to: o[`${r}_name`], lines: [o[`${r}_phone`], fullAddress(o[`${r}_city`], o[`${r}_district`], o[`${r}_address`])] }
      : o.unit
        ? { place: o.sub_community || community, to: o.unit, lines: [o.customer_name] }
        : { place: community, to: o.customer_name, lines: [] }
    return slipReceipt({
      ...to,
      lines: to.lines.filter(Boolean),
      by: o.deliver_by,
      items: o.items.map((i) => ({ name: i.name, qty: i.qty, spec: specs.get(i.product_id) || '' })),
      note: o.note,
      seq: same.length > 1 ? `第 ${same.findIndex((x) => x.id === o.id) + 1} 張，共 ${same.length} 張` : '',
      date: md(o.delivery_date),
      id: o.id,
    })
  }

  // 依序列印；回傳 { printed, error }。error 為空字串＝全部印完或使用者按停止
  async function run(receipts) {
    if (state.busy) return { printed: 0, error: '正在列印其他單據，請稍候' }
    if (!getPrinter().ip) return { printed: 0, error: NO_PRINTER }
    Object.assign(state, { busy: true, done: 0, total: receipts.length, stop: false })
    try {
      await printReceipts(receipts, { onDone: (n) => (state.done = n), stopped: () => state.stop })
      return { printed: state.done, error: '' }
    } catch (e) {
      return { printed: state.done, error: printError(e) }
    } finally {
      state.busy = false
    }
  }

  // 單獨補印一張
  async function printOne(receipt, label) {
    const { error } = await run([receipt])
    const miss = missingChars([receipt])
    toast(error || `已列印${label}${miss.length ? `，「${miss.join('')}」印不出來，請手寫補上` : ''}`)
  }

  return { state, pickOf, slipOf, run, printOne }
}
