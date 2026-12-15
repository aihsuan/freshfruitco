// 蝦皮批次上架：把商品填進賣家自己下載的「批次上傳範本」（xlsx），其他內容原封不動
// 範本的第 1 列是欄位代號（例如 ps_product_name|1|0）、第 3 列是中文欄名、第 2 列有蝦皮的範本代碼，所以不能自己產生新檔，
// 只在「上傳模板」工作表最後面加上資料列。
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const SHEET = '上傳模板'
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
const colName = (n) => (n > 26 ? colName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26))

// 讀出範本：工作表位置、共用字串、各欄位代號與中文欄名
function open(buffer) {
  let files
  try {
    files = unzipSync(new Uint8Array(buffer))
  } catch {
    throw new Error('檔案打不開，請選擇從蝦皮下載的 xlsx 範本')
  }
  const text = (p) => (files[p] ? strFromU8(files[p]) : '')
  const wb = text('xl/workbook.xml')
  const sheet = [...wb.matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)].find((m) => unesc(m[1]) === SHEET)
  if (!sheet) throw new Error('這不是蝦皮的批次上傳範本（找不到「上傳模板」工作表）')
  const rels = text('xl/_rels/workbook.xml.rels')
  const rel = [...rels.matchAll(/<Relationship [^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${sheet[2]}"`))
  const target = rel?.match(/Target="([^"]+)"/)?.[1]
  if (!target) throw new Error('範本格式不正確')
  const sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target}`
  const ssPath = 'xl/sharedStrings.xml'
  const ss = text(ssPath)
  const strings = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unesc([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')))
  const xml = text(sheetPath)
  const cellsOf = (r) => {
    const row = xml.match(new RegExp(`<row [^>]*r="${r}"[^>]*>([\\s\\S]*?)</row>`))?.[1] || ''
    const out = {}
    for (const m of row.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const v = m[3]?.match(/<v>([\s\S]*?)<\/v>/)?.[1]
      const t = m[3]?.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1]
      out[m[1]] = m[2].includes('t="s"') && v != null ? strings[Number(v)] : t != null ? unesc(t) : v ?? ''
    }
    return out
  }
  const keys = cellsOf(1)
  const labels = cellsOf(3)
  const cols = {}
  for (const [c, k] of Object.entries(keys)) cols[String(k).split('|')[0]] = c
  if (!cols.ps_product_name || !cols.ps_price) throw new Error('這不是蝦皮的批次上傳範本（缺少商品名稱或價格欄位）')
  const lastRow = Math.max(6, ...[...xml.matchAll(/<row [^>]*r="(\d+)"/g)].map((m) => Number(m[1])))
  return { files, sheetPath, ssPath, ss, strings, xml, cols, labels, lastRow }
}

// 範本裡的配送方式欄位：[{ col, label }]
export function readTemplate(buffer) {
  const t = open(buffer)
  const channels = Object.entries(t.cols)
    .filter(([k]) => k.startsWith('channel_id'))
    .map(([, c]) => ({ col: c, label: t.labels[c] || '' }))
  return { channels }
}

// rows：[{ 欄位代號: 值 }]，例如 { ps_product_name: '…', ps_price: 680 }；配送方式用 channels: { 欄名: '開啟' }
// 回傳填好的 xlsx（Uint8Array）
export function fillTemplate(buffer, rows) {
  const t = open(buffer)
  const strings = [...t.strings]
  const added = []
  const sIndex = (s) => {
    strings.push(s)
    added.push(s)
    return strings.length - 1
  }
  const byLabel = Object.fromEntries(Object.entries(t.cols).filter(([k]) => k.startsWith('channel_id')).map(([, c]) => [t.labels[c], c]))
  let r = t.lastRow
  const xmlRows = rows.map((row) => {
    r++
    const cells = []
    for (const [key, value] of Object.entries(row)) {
      if (key === 'channels') {
        for (const [label, v] of Object.entries(value)) if (byLabel[label]) cells.push([byLabel[label], v])
      } else if (t.cols[key] && value !== '' && value != null) cells.push([t.cols[key], value])
    }
    cells.sort((a, b) => colNum(a[0]) - colNum(b[0]))
    const body = cells
      .map(([c, v]) => (typeof v === 'number' ? `<c r="${c}${r}"><v>${v}</v></c>` : `<c r="${c}${r}" t="s"><v>${sIndex(String(v))}</v></c>`))
      .join('')
    return `<row r="${r}">${body}</row>`
  })
  let xml = t.xml
  xml = xml.includes('</sheetData>') ? xml.replace('</sheetData>', `${xmlRows.join('')}</sheetData>`) : xml.replace('<sheetData/>', `<sheetData>${xmlRows.join('')}</sheetData>`)
  xml = xml.replace(/<dimension ref="([A-Z]+)\d+:([A-Z]+)\d+"\/>/, (m, a, b) => `<dimension ref="${a}1:${colName(Math.max(colNum(b), 1))}${r}"/>`)
  // 共用字串：加在最後面，並更新數量
  const total = (t.ss.match(/count="(\d+)"/)?.[1] | 0) + added.length
  const ss = t.ss
    .replace(/count="\d+"/, `count="${total}"`)
    .replace(/uniqueCount="\d+"/, `uniqueCount="${strings.length}"`)
    .replace('</sst>', `${added.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`)
  // [Content_Types].xml 放第一個，跟 Excel 存的檔案一樣
  const files = { '[Content_Types].xml': t.files['[Content_Types].xml'], ...t.files, [t.sheetPath]: strToU8(xml), [t.ssPath]: strToU8(ss) }
  return zipSync(files, { level: 6 })
}
