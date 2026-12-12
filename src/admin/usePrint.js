// 抓貨清單與出貨單的列印：把訂單轉成單據，依序送到出單機
// 狀態放在模組層級：整個後台同一時間只會有一批在印
import { reactive } from 'vue'
import { useAdminStore, customerKey } from '../stores/admin'
import { fullAddress } from '../data/twDistricts'
import { needsShip, shipsToOther, slotLabel } from '../utils/shipping'
import { paymentLabel } from '../utils/payments'
import { customerSignReceipt, deliverySignReceipt, pickReceipt, signReceipt, slipReceipt } from '../utils/receipt'
import { getPrinter, missingChars, printReceipts } from '../lib/printer'
import { isoDate } from '../data/demoDb'
import { useToast } from './useToast'

const qtyOf = (orders) => orders.reduce((n, o) => n + o.items.reduce((m, i) => m + i.qty, 0), 0)

// 宅配的收件人與訂購人；同一人時不另外列訂購人
function contactOf(o) {
  const r = o.has_recipient ? 'recipient' : 'buyer'
  return {
    to: o[`${r}_name`],
    toPhone: o[`${r}_phone`],
    address: fullAddress(o[`${r}_city`], o[`${r}_district`], o[`${r}_address`]),
    ...(shipsToOther(o)
      ? { sender: o.sender_name || '', senderPhone: o.sender_phone || '', from: [o.sub_community || o.community, o.unit, o.customer_name].filter(Boolean).join(' ') }
      : o.has_recipient
        ? { buyer: o.buyer_name, buyerPhone: o.buyer_phone }
        : {}),
  }
}

const state = reactive({ busy: false, done: 0, total: 0, stop: false })

export const NO_PRINTER = '請先到「團購設定」最下方設定出單機'
const printError = (e) => (e.message === '連不上出單機' ? '連不上出單機，請確認已開機、這台裝置連著店裡的網路' : e.message)

const md = (iso) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${m}/${d}`
}
const mdw = (iso) => `${md(iso)}（${'日一二三四五六'[new Date(`${iso}T00:00`).getDay()]}）`

export const isOpen = (o) => o.status !== 'shipped'
// 標記已出貨的日期，帶入簽收單；還有沒出貨的就不帶（留空手寫）
function signedOf(orders) {
  if (orders.some((o) => isOpen(o) || !o.shipped_at)) return ''
  return mdw(isoDate(new Date(Math.max(...orders.map((o) => +new Date(o.shipped_at))))))
}

// 代收貨款：櫃檯幫忙收錢用。一筆訂單一行，不自動合併（同一戶有兩筆就列兩行；團主手動合併列印的才合成一行）
// 月結（月底結帳）與宅配不經過櫃檯收款，不列。回傳 { due: [{ who, id, total }], paid: [{ who, id }], sum }
// leadOf(o)：合併列印的訂單回傳代表這組的訂單 id，同一組合成一行（訂單編號用＋連接）
export function collectOf(orders, leadOf = (o) => o.id) {
  const rows = new Map()
  for (const o of orders.filter((x) => !needsShip(x) && x.payment_method !== 'monthly')) {
    const k = leadOf(o)
    const row = rows.get(k)
    if (row) {
      row.ids.push(o.id)
      row.total += o.total
    } else rows.set(k, { who: o.unit || o.customer_name || '未填', ids: [o.id], total: o.total, paid: o.payment_status === 'paid' })
  }
  const list = [...rows.values()]
    .map((x) => ({ ...x, id: x.ids.join('＋') }))
    .sort((a, b) => a.who.localeCompare(b.who, 'zh-Hant', { numeric: true }) || a.id.localeCompare(b.id))
  const due = list.filter((x) => !x.paid)
  return { due, paid: list.filter((x) => x.paid), sum: due.reduce((n, x) => n + x.total, 0) }
}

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

  // 合併列印：代表這組的訂單 id（沒有合併就是自己）與這組的所有訂單
  const leadOf = (o) => store.validMerge(o)?.lead || o.id
  const membersOf = (o) => store.validMerge(o)?.members || [o]
  // 合併的訂單：同一商品、同一單價合成一行
  function mergedItems(list) {
    const map = new Map()
    for (const o of list)
      for (const i of o.items) {
        const k = `${i.product_id}|${i.price}`
        const row = map.get(k)
        if (row) row.qty += i.qty
        else map.set(k, { ...i })
      }
    return [...map.values()]
  }

  const communityOf = (o) => store.communityName(o.community_id) || o.community

  // 送達地點：有子社區就看子社區，沒有就是整個社區；宅配每張訂單各自一個
  // 宅配的排在社區後面；社區訂單寄給其他收件人的不用簽收單（noSign）
  // 簽收單預設納入這個地點的全部訂單（counted）；不要納入的戶別在列印視窗取消勾選
  // 回傳 [{ key, place, delivery, orders, counted, qty }]
  function placesOf(orders) {
    const map = new Map()
    for (const o of orders) {
      const delivery = needsShip(o)
      const key = delivery ? `order|${o.id}` : `${o.community_id}|${o.sub_community || ''}`
      if (!map.has(key)) map.set(key, { key, delivery, noSign: shipsToOther(o), place: delivery ? `宅配 ${contactOf(o).to}` : o.sub_community || communityOf(o), orders: [] })
      map.get(key).orders.push(o)
    }
    return [...map.values()].sort((a, b) => a.delivery - b.delivery).map((g) => {
      return { ...g, counted: g.orders, qty: qtyOf(g.orders) }
    })
  }

  // 一個地點的簽收單；skip：不納入的訂單 id
  function signOf(g, skip = new Set()) {
    if (skip.size) {
      const counted = g.counted.filter((x) => !skip.has(x.id))
      g = { ...g, counted, qty: qtyOf(counted) }
    }
    const [o] = g.orders
    const signed = signedOf(g.counted)
    return g.delivery
      ? deliverySignReceipt({ contact: contactOf(o), qty: g.qty, date: md(o.delivery_date), id: o.id, signed })
      : signReceipt({ place: g.place, date: mdw(o.delivery_date), orders: g.counted.length, qty: g.qty, signed, collect: collectOf(g.counted, leadOf) })
  }

  // 出貨單、簽收單上的商品；合併列印的把整組的商品一起列。withPrice：附單價（含金額的出貨單）
  const itemsOf = (o, withPrice = false) => {
    const specs = new Map(store.products.map((p) => [p.id, p.spec]))
    return mergedItems(membersOf(o)).map((i) => ({ name: i.name, qty: i.qty, spec: specs.get(i.product_id) || '', ...(withPrice ? { price: i.price } : {}) }))
  }
  const idsOf = (o) => membersOf(o).map((x) => x.id).join('＋')
  // 社區／辦公室訂單的收件對象：有戶別就以戶別為主
  const receiverOf = (o) =>
    o.unit
      ? { place: o.sub_community || communityOf(o), to: o.unit, name: o.customer_name }
      : { place: communityOf(o), to: o.customer_name }

  // 單一訂單的簽收單：宅配用宅配格式，其他給客人本人簽名
  const customerSignOf = (o) =>
    o.buyer_name
      ? signOf(placesOf([o])[0])
      : customerSignReceipt({ ...receiverOf(o), items: itemsOf(o), date: md(store.shipDate(o)), id: idsOf(o), signed: signedOf(membersOf(o)) })

  // 出貨單能不能附金額：寄給別人（收件人不是訂購人）的不印，避免收禮的人看到價格
  const canShowAmount = (o) => !o.has_recipient
  // 一張訂單的出貨單；withAmount：附上金額與付款狀態（給需要知道金額的客人）
  function slipOf(o, withAmount = false) {
    // 同一天同一戶有幾張出貨單（合併列印的算一張；寄給別人的另外打包，不算）
    const units = new Set(
      store.orders
        .filter(
          (x) =>
            x.status !== 'cancelled' &&
            store.shipDate(x) === store.shipDate(o) &&
            customerKey(x) === customerKey(o) &&
            (leadOf(x) === leadOf(o) || (!shipsToOther(x) && !shipsToOther(o))),
        )
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map(leadOf),
    )
    const same = [...units]
    const list = membersOf(o)
    const sum = (f) => list.reduce((n, x) => n + f(x), 0)
    const to = needsShip(o)
      ? { place: '宅配', contact: contactOf(o) }
      : receiverOf(o)
    return slipReceipt({
      ...to,
      by: o.deliver_by,
      slot: slotLabel(o.ship_slot),
      items: itemsOf(o, withAmount && canShowAmount(o)),
      money:
        withAmount && canShowAmount(o)
          ? {
              subtotal: sum((x) => x.subtotal ?? x.total - (x.shipping_fee || 0)),
              fee: sum((x) => x.shipping_fee || 0),
              total: sum((x) => x.total),
              label: paymentLabel(o),
              paid: o.payment_status === 'paid',
              monthly: o.payment_method === 'monthly',
            }
          : null,
      note: o.note,
      seq: same.length > 1 ? `第 ${same.indexOf(leadOf(o)) + 1} 張，共 ${same.length} 張` : '',
      date: md(store.shipDate(o)),
      id: idsOf(o),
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

  return { state, pickOf, placesOf, signOf, customerSignOf, slipOf, canShowAmount, leadOf, run, printOne }
}
