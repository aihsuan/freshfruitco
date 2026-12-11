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

const pad = (left, right, width = LINE_W) => left + ' '.repeat(Math.max(1, width - textWidth(left) - textWidth(right))) + right

// 商品列：名稱在左、數量靠右，名稱太長往下折；規格在下一行，抓貨清單再加單價（有兩種以上就各列數量）
function itemLines(items, lead = '') {
  const indent = ' '.repeat(textWidth(lead))
  const nameW = LINE_W - textWidth(lead) - 5
  return items.flatMap((i, n) => {
    const [first = '', ...more] = wrap(i.name, nameW)
    return [
      ...(n ? [{ text: DASH }] : []),
      { text: pad(lead + first, `x${i.qty}`), bold: true },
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
// 社區／辦公室寄給別人：{ sender, senderPhone, from }，印寄件人，from 是訂購的社區戶別（對單用）
const contactLines = ({ to, toPhone, address, buyer, buyerPhone, sender, senderPhone, from }) => [
  ...strong(buyer || from ? '收件人' : '訂購人／收件人'),
  ...large(to),
  ...normal(toPhone),
  ...normal(address),
  ...(buyer ? [{ text: DASH }, ...strong('訂購人'), ...normal(`${buyer} ${buyerPhone}`)] : []),
  ...(sender ? [{ text: DASH }, ...strong('寄件人'), ...normal(`${sender} ${senderPhone}`)] : []),
  ...(from ? [...(sender ? [] : [{ text: DASH }]), ...normal(`訂購：${from}`)] : []),
]

// 蓋章（簽名）處：留空白行（一行約 4mm）；signed＝已出貨的日期，沒有就留空手寫
const stampLines = (blank, signed, title = '簽收蓋章') => [
  rule,
  ...strong(title),
  ...Array.from({ length: blank }, () => ({ text: '' })),
  rule,
  { text: signed ? `簽收日期：${signed}` : '簽收時間：   月   日   ：' },
]

// 簽收單：一個地點一張，給櫃檯或管理室蓋章。{ place, date, orders, qty, signed }
export const signReceipt = ({ place, date, orders, qty, signed }) => [
  ...strong('簽收單'),
  ...large(place),
  ...normal(`${date}出貨`),
  rule,
  { text: pad('訂單', `${orders} 筆`) },
  { text: pad('共', `${qty} 件`, LINE_W / 2), bold: true, w: 2, h: 2 },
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

// 出貨單：{ place, to, name, contact, by, slot, items, note, seq, date, id }；不印價格與收款方式
// 宅配給 contact（收件人、訂購人、電話、地址），其他給 to（戶別或訂購人）與選填的 name
export function slipReceipt({ place, to, name, contact, by, slot, items, note, seq, date, id }) {
  return [
    ...strong(place),
    ...(contact ? contactLines(contact) : [...large(to), ...normal(name)]),
    ...(by ? [{ text: `${by} 前送達`, bold: true, h: 2 }] : []),
    ...(slot ? [{ text: `希望${slot}送達`, bold: true, h: 2 }] : []),
    rule,
    ...itemLines(items),
    rule,
    ...(note ? wrap(`備註：${note}`, LINE_W).map((text) => ({ text, bold: true })) : []),
    { text: `共 ${items.reduce((n, i) => n + i.qty, 0)} 件${seq ? `（${seq}）` : ''}` },
    { text: `${date} 出貨 ${id}` },
  ]
}
