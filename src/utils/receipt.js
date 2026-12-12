// 58mm 單據的文字排版。回傳一行一行的內容，送出單機時再轉成指令（src/lib/printer.js）
// 每行：{ text, bold, w, h }（w、h 為放大倍數）；{ rule: 'medium' } 為實線
// 中文 2 格、英數 1 格；一行 30 格，與 VisionPOS 在同一台機器上的設定相同
import { textWidth } from './big5'

export const LINE_W = 30
const DASH = '-'.repeat(LINE_W)
const rule = { rule: 'medium' }

// 依寬度斷行；英數字（電話、A8-2、#40）盡量不從中間切開
export function wrap(text, width) {
  const tokens = String(text ?? '').replace(/\s+/g, ' ').trim().match(/[\x21-\x7e]+|./gu) || []
  const lines = []
  let cur = ''
  for (const t of tokens) {
    const parts = textWidth(t) > width ? [...t] : [t]
    for (const p of parts) {
      if (cur && textWidth(cur) + textWidth(p) > width) {
        lines.push(cur.trimEnd())
        cur = ''
      }
      if (cur || p !== ' ') cur += p
    }
  }
  if (cur.trim()) lines.push(cur.trimEnd())
  return lines
}

export const usd = (n) => `$${Number(n || 0).toLocaleString('en-US')}`
const pad = (left, right, width = LINE_W) => left + ' '.repeat(Math.max(1, width - textWidth(left) - textWidth(right))) + right

// 商品列：名稱在左、數量靠右，名稱太長往下折；規格在下一行，抓貨清單再加單價（有兩種以上就各列數量）
// 附金額的出貨單：i.price 有值時，數量後面再加小計（x2  $640）
function itemLines(items, lead = '') {
  const indent = ' '.repeat(textWidth(lead))
  return items.flatMap((i, n) => {
    const right = i.price != null ? `x${i.qty}  ${usd(i.price * i.qty)}` : `x${i.qty}`
    const [first = '', ...more] = wrap(i.name, LINE_W - textWidth(lead) - textWidth(right) - 1)
    return [
      ...(n ? [{ text: DASH }] : []),
      { text: pad(lead + first, right), bold: true },
      ...more.map((t) => ({ text: indent + t, bold: true })),
      ...wrap(i.spec, LINE_W - textWidth(lead)).map((t) => ({ text: indent + t })),
      ...(i.prices || []).map(({ price, qty }, _, all) => {
        const text = `${indent}單價 $${price.toLocaleString('en-US')}`
        return { text: all.length > 1 ? pad(text, `${qty} 件`) : text, bold: true }
      }),
    ]
  })
}

// 抓貨清單：{ date, scope, orders, items: [{ name, spec, qty, prices: [{ price, qty }] }] }
export function pickReceipt({ date, scope, orders, items }) {
  return [
    { text: '抓貨清單', bold: true, w: 2, h: 2 },
    ...wrap(`${date} ${scope}`, LINE_W).map((text) => ({ text })),
    { text: `${orders} 筆訂單 共 ${items.reduce((n, i) => n + i.qty, 0)} 件` },
    rule,
    ...itemLines(items, '□ '),
    rule,
  ]
}

const normal = (text) => wrap(text, LINE_W).map((t) => ({ text: t }))
const strong = (text) => wrap(text, LINE_W).map((t) => ({ text: t, bold: true }))
const large = (text) => wrap(text, LINE_W / 2).map((t) => ({ text: t, bold: true, w: 2, h: 2 }))

// 宅配的聯絡資料：{ to, toPhone, address, buyer, buyerPhone }；沒有 buyer＝訂購人就是收件人，只印一次
// 社區／辦公室寄給別人：{ sender, senderPhone, from }，只印寄件人；沒有寄件人時才印 from（訂購的社區戶別）
const contactLines = ({ to, toPhone, address, buyer, buyerPhone, sender, senderPhone, from }) => [
  ...strong(buyer || from ? '收件人' : '訂購人／收件人'),
  ...large(to),
  ...normal(toPhone),
  ...normal(address),
  ...(buyer ? [{ text: DASH }, ...strong('訂購人'), ...normal(`${buyer} ${buyerPhone}`)] : []),
  ...(sender ? [{ text: DASH }, ...strong('寄件人'), ...normal(`${sender} ${senderPhone}`)] : []),
  ...(from && !sender ? [{ text: DASH }, ...normal(`訂購：${from}`)] : []),
]

// 蓋章（簽名）處：留空白行（一行約 4mm）；signed＝已出貨的日期，沒有就留空手寫
const stampLines = (blank, signed, title = '簽收蓋章') => [
  rule,
  ...strong(title),
  ...Array.from({ length: blank }, () => ({ text: '' })),
  rule,
  { text: signed ? `簽收日期：${signed}` : '簽收時間：   月   日   ：' },
]

// 代收貨款：一筆訂單一行（戶別 訂單編號　金額），已付款的另外列。collect：{ due, paid, sum }
function collectLines({ due, paid, sum }) {
  if (!due.length && !paid.length) return []
  return [
    rule,
    ...strong('代收貨款'),
    ...due.map((x) => ({ text: pad(`${x.who} ${x.id}`, usd(x.total)) })),
    ...(due.length ? [{ text: DASH }] : []),
    { text: pad('應收', usd(sum), LINE_W / 2), bold: true, w: 2, h: 2 },
    ...(paid.length ? [{ text: DASH }, ...strong('已付款，不用收'), ...paid.map((x) => ({ text: `${x.who} ${x.id}` }))] : []),
  ]
}

// 簽收單：一個地點一張，給櫃檯或管理室蓋章；有要代收的貨款一起列在蓋章處上面
// { place, date, orders, qty, signed, collect }
export const signReceipt = ({ place, date, orders, qty, signed, collect }) => [
  ...strong('簽收單'),
  ...large(place),
  ...normal(`${date}出貨`),
  rule,
  { text: pad('訂單', `${orders} 筆`) },
  { text: pad('共', `${qty} 件`, LINE_W / 2), bold: true, w: 2, h: 2 },
  ...(collect ? collectLines(collect) : []),
  ...stampLines(5, signed),
]

// 宅配簽收單：一張訂單一張。{ contact, qty, date, id, signed }
export const deliverySignReceipt = ({ contact, qty, date, id, signed }) => [
  ...strong('宅配簽收單'),
  ...contactLines(contact),
  rule,
  { text: pad('共', `${qty} 件`, LINE_W / 2), bold: true, w: 2, h: 2 },
  { text: `${date} 出貨 ${id}` },
  ...stampLines(4, signed),
]

// 客戶簽收單：一張訂單一張，客人本人點收簽名（例如提前取貨）。{ place, to, name, items, date, id, signed }
export const customerSignReceipt = ({ place, to, name, items, date, id, signed }) => [
  ...strong('客戶簽收單'),
  ...normal(place),
  ...large(to),
  ...normal(name),
  rule,
  ...itemLines(items),
  rule,
  { text: pad('共', `${items.reduce((n, i) => n + i.qty, 0)} 件`, LINE_W / 2), bold: true, w: 2, h: 2 },
  { text: `原訂 ${date} 出貨 ${id}` },
  ...stampLines(4, signed, '客戶簽名'),
]

// 附金額的出貨單最下面：小計、運費、總計與付款狀態。money：{ subtotal, fee, total, label, paid, monthly }
function moneyLines({ subtotal, fee, total, label, paid, monthly }) {
  return [
    { text: pad('商品小計', usd(subtotal)) },
    ...(fee ? [{ text: pad('運費', usd(fee)) }] : []),
    { text: pad('總計', usd(total), LINE_W / 2), bold: true, w: 2, h: 2 },
    { text: DASH },
    ...(paid
      ? [{ text: pad(label, '已付款'), bold: true }]
      : monthly
        ? [{ text: pad(label, '月底統一結帳'), bold: true }]
        : [{ text: pad(label, '待付款'), bold: true }, { text: `應收 ${usd(total)}`, bold: true, w: 2, h: 2 }]),
  ]
}

// 出貨單：{ place, to, name, contact, by, slot, items, note, seq, date, id, money }；預設不印價格與收款方式
// 給需要知道金額的客人：帶 money，品項加上小計，最下面印總計與付款狀態
// 宅配給 contact（收件人、訂購人、電話、地址），其他給 to（戶別或訂購人）與選填的 name
export function slipReceipt({ place, to, name, contact, by, slot, items, note, seq, date, id, money }) {
  return [
    ...strong(place),
    ...(contact ? contactLines(contact) : [...large(to), ...normal(name)]),
    ...(by ? [{ text: `${by} 前送達`, bold: true, h: 2 }] : []),
    ...(slot ? [{ text: `希望${slot}送達`, bold: true, h: 2 }] : []),
    rule,
    ...itemLines(items),
    rule,
    ...(money ? [...moneyLines(money), rule] : []),
    ...(note ? wrap(`備註：${note}`, LINE_W).map((text) => ({ text, bold: true })) : []),
    { text: `共 ${items.reduce((n, i) => n + i.qty, 0)} 件${seq ? `（${seq}）` : ''}` },
    ...normal(`${date} 出貨 ${id}`),
  ]
}
