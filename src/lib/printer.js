// Star mC-Print3 出單機（StarWebPRNT）：網頁經由店內網路直接送到出單機的 IP，不用驅動程式
// 與 VisionPOS 共用同一台：每張單分開送、中間留空檔，讓 POS 的發票可以插隊
import { StarWebPrintBuilder } from './starwebprnt/StarWebPrintBuilder.js'
import { StarWebPrintTrader } from './starwebprnt/StarWebPrintTrader.js'
import { toBig5, unprintable } from '../utils/big5'

const DOTS = 384 // 58mm 紙的可印寬度（48mm、203dpi）
const GAP = 800 // 每張單之間的空檔（毫秒）

/* ---------- 設定：存在這台裝置 ---------- */
const KEY = 'ffc-printer-v1'
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent)
export function getPrinter() {
  let saved = {}
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    /* 資料壞掉就用預設值 */
  }
  // iPhone 一定要走 HTTPS（瀏覽器會擋 HTTP），所以預設打開
  return { ip: '', https: isIOS, ...saved }
}
export const savePrinter = ({ ip, https }) => localStorage.setItem(KEY, JSON.stringify({ ip, https }))

// 只接受店內網路的 IP
export function validIp(ip) {
  const p = String(ip).split('.')
  if (p.length !== 4 || p.some((n) => !/^\d{1,3}$/.test(n) || Number(n) > 255)) return false
  const [a, b] = p.map(Number)
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

/* ---------- 送出 ---------- */
function send(request, { ip, https }, timeout) {
  return new Promise((resolve, reject) => {
    const trader = new StarWebPrintTrader({ url: `${https ? 'https' : 'http'}://${ip}/StarWebPRNT/SendMessage`, papertype: 'normal', timeout })
    const offline = () => reject(new Error('連不上出單機'))
    trader.onError = offline
    trader.onTimeout = offline
    trader.onReceive = (r) => {
      if (trader.isCoverOpen(r)) return reject(new Error('出單機的上蓋沒有關好'))
      if (trader.isPaperEnd(r)) return reject(new Error('出單機沒有紙了'))
      if (r.traderSuccess !== 'true') return reject(new Error(`出單機沒有印出來（代碼 ${r.traderCode || '不明'}）`))
      resolve()
    }
    trader.sendMessage({ request })
  })
}

// 只確認連得上，不會出紙
export const testConnection = (printer) => send(new StarWebPrintBuilder().createInitializationElement(), printer, 5000)

// 單據內容（utils/receipt.js）→ 出單機指令，最後裁切
export function toRequest(lines) {
  const b = new StarWebPrintBuilder()
  let req = b.createInitializationElement() + b.createTextElement({ codepage: 'big5' })
  for (const l of lines) {
    if (l.rule) req += b.createRuledLineElement({ thickness: l.rule, width: DOTS })
    // 放大與粗體會一直沿用到下一行，所以每行都要寫明
    else req += b.createTextElement({ emphasis: !!l.bold, width: l.w || 1, height: l.h || 1, data: toBig5(l.text + '\n'), binary: true })
  }
  return req + b.createCutPaperElement({ feed: true })
}

// 依序列印多張；onDone(第幾張) 每印完一張呼叫一次；stopped() 為 true 時不再印下一張
// 中途失敗會丟出錯誤，已印的張數在 error.printed
export async function printReceipts(receipts, { printer = getPrinter(), onDone = () => {}, stopped = () => false } = {}) {
  for (const [i, lines] of receipts.entries()) {
    if (i) await new Promise((r) => setTimeout(r, GAP))
    if (stopped()) return
    try {
      await send(toRequest(lines), printer, 10000)
    } catch (e) {
      e.printed = i
      throw e
    }
    onDone(i + 1)
  }
}

export const missingChars = (receipts) => unprintable(receipts.flat().map((l) => l.text || '').join(''))
