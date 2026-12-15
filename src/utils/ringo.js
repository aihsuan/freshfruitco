// 匯入 RINGO 林果官網（ringofruit.com）：同名商品合成官網的一個商品，後台的規格變成官網的規格
// 官網是另一個 Supabase 專案；下面是官網前台本來就公開的網址與公開金鑰（不是密鑰），
// 寫入權限由官網的員工登入與 RLS 把關。
export const RINGO = {
  url: 'https://twclnvvhlsjeqtiicync.supabase.co',
  key: 'sb_publishable_-rBs2B4YTQ3_h3QESPEh5A_pdMCxJy3',
  site: 'https://ringofruit.com',
  bucket: 'product-images',
  temps: ['冷藏', '常溫', '冷凍'],
}

export const ringoEditUrl = (id) => `${RINGO.site}/admin/products/${id}`

// 同官網後台的網址代稱規則：英數與中文保留，其他換成 -
export function slugify(s) {
  return String(s || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

// 已經被用掉的代稱 → 加上 -2、-3…
export function uniqueSlug(base, taken) {
  const root = base || `product-${Date.now().toString(36)}`
  if (!taken.has(root)) return root
  for (let i = 2; ; i++) if (!taken.has(`${root}-${i}`)) return `${root}-${i}`
}

// 勾選的商品依名稱分組，產生每組可編輯的草稿
export function draftsOf(products) {
  const map = new Map()
  for (const p of products) {
    const name = p.name.trim()
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(p)
  }
  return [...map].map(([name, items]) => ({
    key: name,
    name,
    description: items.find((p) => p.web_description)?.web_description || '',
    collections: [],
    temp: '冷藏',
    slug: '', // 留空自動用名稱產生
    sku: '', // 留空自動產生
    items: items.map((p) => ({
      id: p.id,
      image_url: p.image_url,
      label: (p.spec || '').trim(),
      price: p.store_price ? String(p.store_price) : '',
    })),
    imported: items.some((p) => p.web_product_id),
  }))
}

const posInt = (v) => /^\d+$/.test(String(v).trim()) && Number(v) > 0
// 自己填的網址代稱：小寫英數、中文，用 - 連接
export const validSlug = (s) => /^[a-z0-9\u4e00-\u9fff]+(-[a-z0-9\u4e00-\u9fff]+)*$/.test(s)
export const validSku = (s) => /^[A-Za-z0-9._-]{1,40}$/.test(s)

// 一組草稿的問題（空陣列＝可以匯入）
export function problemsOf(d) {
  const bad = []
  if (!d.name.trim()) bad.push('請填商品名稱')
  if (!d.collections.length) bad.push('請選至少一個商品系列')
  if (d.items.some((i) => !i.image_url)) bad.push('有規格沒有商品圖')
  if (d.items.some((i) => !posInt(i.price))) bad.push('請填官網售價（正整數）')
  const slug = d.slug.trim()
  if (slug && !validSlug(slug)) bad.push('網址代稱只能用小寫英文、數字、中文，並用 - 連接（例如 japan-persimmon）')
  const sku = d.sku.trim()
  if (sku && !validSku(sku)) bad.push('SKU 只能用英文、數字和 - _ .，最多 40 字')
  if (d.items.length > 1) {
    const labels = d.items.map((i) => i.label.trim())
    if (labels.some((l) => !l)) bad.push('同名商品的規格名稱不能空白')
    else if (new Set(labels).size !== labels.length) bad.push('規格名稱重複')
  }
  return bad
}

// 寫進官網 products 的欄位（不含圖片、代稱、編號）
export function productFields(d) {
  const prices = d.items.map((i) => Number(i.price))
  const single = d.items.length === 1
  return {
    name: d.name.trim(),
    description: d.description.trim() || null,
    base_price: Math.min(...prices),
    spec: single ? d.items[0].label.trim() || null : null,
    delivery_temp: d.temp,
    tags: [...d.collections],
    is_active: true, // 匯入後直接上架；出貨日期、SEO 到官網補
  }
}
