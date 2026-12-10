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

// 商品列：名稱在左、數量靠右，名稱太長往下折；規格在下一行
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
    ]
  })
}

// 抓貨清單：{ date, scope, orders, items: [{ name, spec, qty }] }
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

// 出貨單：{ place, to, lines, by, items, note, seq, date, id }；不印價格與收款方式
export function slipReceipt({ place, to, lines = [], by, items, note, seq, date, id }) {
  return [
    ...wrap(place, LINE_W).map((text) => ({ text, bold: true })),
    ...wrap(to, LINE_W / 2).map((text) => ({ text, bold: true, w: 2, h: 2 })),
    ...lines.flatMap((l) => wrap(l, LINE_W)).map((text) => ({ text })),
    ...(by ? [{ text: `${by} 前送達`, bold: true, h: 2 }] : []),
    rule,
    ...itemLines(items),
    rule,
    ...(note ? wrap(`備註：${note}`, LINE_W).map((text) => ({ text, bold: true })) : []),
    { text: `共 ${items.reduce((n, i) => n + i.qty, 0)} 件${seq ? `（${seq}）` : ''}` },
    { text: `${date} 出貨 ${id}` },
  ]
}
