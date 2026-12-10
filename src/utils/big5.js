// 把文字轉成 Big5 位元組（binary string），給 StarWebPRNT 的 binary 模式用
// 出單機的中文字型用 Big5 定址（T-Chinese），直接送 UTF-8 會印成別的字
// 對照表由瀏覽器內建的 Big5 解碼器反推，不用另外裝套件。只收標準區，排除出單機沒有字型的香港增補字
let table = null

function build() {
  table = new Map()
  const dec = new TextDecoder('big5')
  for (let hi = 0xa1; hi <= 0xf9; hi++) {
    if (hi === 0xc7 || hi === 0xc8) continue
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo > 0x7e && lo < 0xa1) continue
      if (hi === 0xc6 && lo > 0x7e) continue
      const ch = dec.decode(new Uint8Array([hi, lo]))
      if ([...ch].length === 1 && ch !== '�' && !table.has(ch)) table.set(ch, String.fromCharCode(hi, lo))
    }
  }
}

// 出單機沒有、但有相同意思的字
const SAME = { '・': '‧', '·': '‧', '–': '-', '—': '-', '−': '-' }
const encodeChar = (ch) => {
  if (ch.charCodeAt(0) < 0x80) return ch
  if (!table) build()
  return table.get(ch) ?? table.get(SAME[ch]) ?? SAME[ch] ?? null
}

// 印不出來的字改印「□」
export const toBig5 = (text) => [...text].map((ch) => encodeChar(ch) ?? encodeChar('□')).join('')

// 這段文字裡出單機印不出來的字（罕用字、表情符號）
export const unprintable = (text) => [...new Set([...text].filter((ch) => encodeChar(ch) === null))]

// 顯示寬度：中文 2 格、英數 1 格
export const textWidth = (text) => [...text].reduce((n, ch) => n + (ch.charCodeAt(0) < 0x80 ? 1 : 2), 0)
