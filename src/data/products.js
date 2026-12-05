// 示範商品資料：接上 Supabase 之前使用，欄位與之後的 products 資料表一致
// 商品圖一律 1:1 正方形（建議 800×800）
const img = (id) => `https://images.unsplash.com/photo-${id}?w=600&h=600&fit=crop&q=70&auto=format`

// 預設分類（示範模式的初始資料；正式資料在 Supabase 的 categories 表，可在後台編輯）
export const defaultCategories = [
  { id: 'japan', name: '日本水果', sort_order: 0 },
  { id: 'taiwan', name: '台灣水果', sort_order: 1 },
  { id: 'gift', name: '禮盒', sort_order: 2 },
]

export const demoProducts = [
  { id: 'p1', name: '青森蜜蘋果', spec: '日本青森 · 4 入', price: 320, category: 'japan', image_url: img('1568702846914-96b305d2aaeb') },
  { id: 'p2', name: '巨峰葡萄', spec: '彰化溪湖 · 1 kg', price: 680, category: 'taiwan', image_url: img('1596363505729-4190a9506133') },
  { id: 'p3', name: '珍珠芭樂', spec: '高雄燕巢 · 3 斤', price: 150, category: 'taiwan', image_url: img('1536511132770-e5058c7e8c46') },
  { id: 'p4', name: '溫州蜜柑', spec: '日本和歌山 · 2 kg', price: 350, category: 'japan', image_url: img('1547514701-42782101795e') },
  { id: 'p5', name: '珍珠番茄', spec: '嘉義 · 600 g', price: 180, category: 'taiwan', image_url: img('1546094096-0df4bcaaa337') },
  { id: 'p6', name: '大湖草莓', spec: '苗栗大湖 · 1 盒', price: 450, category: 'taiwan', image_url: img('1601004890684-d8cbf643f5f2') },
  { id: 'p7', name: '愛文芒果', spec: '台南玉井 · 5 斤', price: 380, category: 'taiwan', image_url: img('1553279768-865429fa0078') },
  { id: 'p8', name: '季節綜合禮盒', spec: '當季精選 · 6 種', price: 1280, category: 'gift', image_url: img('1610832958506-aa56368176cf') },
]
