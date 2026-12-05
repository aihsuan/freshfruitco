// 示範 Banner：之後由後台上傳，存在 Supabase 的 banners 資料表
// 欄位：image_url（1200×600 px，2:1，見 src/config/media.js）、
//       title / subtitle（選填；若 banner 圖本身已有文字就留空）、alt（無障礙描述）
const img = (id) => `https://images.unsplash.com/photo-${id}?w=1200&h=600&fit=crop&q=70&auto=format`

export const demoBanners = [
  {
    id: 'b1',
    image_url: img('1464965911861-746a04b4bca6'),
    title: '大湖草莓季',
    subtitle: '產地直送 · 限量預購',
    alt: '大湖草莓季，產地直送限量預購',
  },
  {
    id: 'b2',
    image_url: img('1610832958506-aa56368176cf'),
    title: '年節水果禮盒',
    subtitle: '社區團購價 9 折',
    alt: '年節水果禮盒，社區團購價 9 折',
  },
  {
    id: 'b3',
    image_url: img('1577234286642-fc512a5f8f11'),
    title: '冬季柑橘鮮採',
    subtitle: '酸甜多汁，一箱就夠',
    alt: '冬季柑橘鮮採',
  },
]
