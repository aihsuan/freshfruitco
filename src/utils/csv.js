// 下載 CSV（Excel 可直接開啟）
function csvCell(v) {
  let t = String(v ?? '')
  // 客人輸入的文字開頭是 = + - @ 時，Excel 會當成公式，前面加 ' 避免
  if (/^[=+\-@]/.test(t)) t = "'" + t
  return /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t
}
// 電話等開頭是 0 的數字，Excel 會吃掉 0，用 ="..." 保留成文字
export const csvText = (v) => ({ raw: v ? `="${String(v).replaceAll('"', '')}"` : '' })
export const toCsv = (rows) => rows.map((row) => row.map((v) => (v && typeof v === 'object' ? v.raw : csvCell(v))).join(',')).join('\r\n')
export function saveCsv(text, name) {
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
