// 蝦皮批次上架的規則：同名商品合成一個蝦皮商品（後台的規格變成蝦皮的規格選項）
export const SHOPEE = {
  suffix: '【台中市區滿500免運到家】',
  category: 102084, // 美食、伴手禮 > 生鮮食品 > 水果 > 蘋果、梨子
  stock: 100,
  channel: '賣家宅配：冷藏', // 只開這個配送方式，其他關閉
  variationName: '規格',
  // 每個商品描述最後都加上的固定說明（蝦皮描述至少 60 字）
  footer: [
    '※ 依據消費者保護法之規定，生鮮水果屬易於腐敗、保存期限較短之商品，原則上不適用七日無條件解除權；如有商品瑕疵或運送損傷，仍可依法提出相關權利主張。',
    '※ 如因物流運送途中造成碰傷等現象，商品到貨時請先檢查，請保持商品原狀並盡可能拍照錄影備存，我們將在工作日24小時內回覆。',
    '追蹤 RINGO 林果｜掌握每週最新到貨水果',
    '#台中水果 #台中水果店 #台中水果禮盒 #台中送禮推薦 #台中水果宅配 #精品水果 #台灣水果',
  ].join('\n\n'),
}
const len = (s) => [...String(s || '')].length

// 把勾選的商品分組並檢查。回傳 { groups: [{ name, title, items }], problems: [{ name, reason }] }
export function groupForShopee(products) {
  const map = new Map()
  for (const p of products) {
    const name = p.name.trim()
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(p)
  }
  const groups = []
  const problems = []
  for (const [name, items] of map) {
    const title = name + SHOPEE.suffix
    const bad = []
    if (len(title) > 60) bad.push(`名稱加上後綴共 ${len(title)} 字，蝦皮上限 60 字`)
    if (len(title) < 10) bad.push('名稱加上後綴不到 10 字')
    const noPrice = items.filter((p) => !p.shopee_price)
    if (noPrice.length) bad.push(`${noPrice.map((p) => p.spec || p.name).join('、')} 沒有填蝦皮售價`)
    const noImage = items.filter((p) => !p.image_url)
    if (noImage.length) bad.push(`${noImage.map((p) => p.spec || p.name).join('、')} 沒有商品圖`)
    if (items.length > 1) {
      const specs = items.map((p) => (p.spec || '').trim())
      if (specs.some((s) => !s)) bad.push('同名商品有規格空白，蝦皮的規格選項必填')
      else if (new Set(specs).size !== specs.length) bad.push('同名商品有一樣的規格')
      const long = specs.filter((s) => len(s) > 20)
      if (long.length) bad.push(`規格「${long[0]}」超過 20 字`)
      const prices = items.map((p) => p.shopee_price).filter(Boolean)
      if (prices.length && Math.max(...prices) > Math.min(...prices) * 5) bad.push('最貴的規格超過最便宜的 5 倍')
      if (items.length > 50) bad.push('規格超過 50 個')
    }
    if (bad.length) problems.push({ name, reason: bad.join('；') })
    else groups.push({ name, title, items })
  }
  return { groups, problems }
}

// 蝦皮的商品描述：標題、規格、商品介紹（可留空）、固定說明
export function descriptionOf(group, intro = '') {
  const { title, items } = group
  const specs = items.map((p) => (p.spec || '').trim()).filter(Boolean)
  const spec = items.length > 1 ? specs.join('／') : specs[0] || ''
  const head = spec ? `${title}\n規格：${spec}` : title
  return [head, intro.trim(), SHOPEE.footer].filter(Boolean).join('\n\n')
}

// 一組（一個蝦皮商品）的資料列；imageOf(p) 回傳該商品轉好的 JPG 網址
export function rowsOf(group, n, imageOf, intro = '') {
  const { title, items } = group
  const multi = items.length > 1
  const desc = descriptionOf(group, intro)
  const images = items.map(imageOf)
  const extra = Object.fromEntries(images.slice(1, 9).map((u, i) => [`ps_item_image_${i + 1}`, u]))
  return items.map((p) => ({
    ps_category: SHOPEE.category,
    ps_product_name: title,
    ps_product_description: desc,
    ...(multi
      ? {
          et_title_variation_integration_no: String(n),
          et_title_variation_1: SHOPEE.variationName,
          et_title_option_for_variation_1: p.spec.trim(),
          et_title_image_per_variation: imageOf(p),
        }
      : {}),
    ps_price: Number(p.shopee_price),
    ps_stock: SHOPEE.stock,
    ps_item_cover_image: images[0],
    ...extra,
    channels: 'all', // 由呼叫端換成各配送方式的開啟／關閉
  }))
}
