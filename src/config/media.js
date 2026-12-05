// 後台上傳圖片的規格（前台顯示與後台上傳提示共用這份設定）
export const MEDIA = {
  // 品牌 Logo：前台顯示高度 36px，以 3 倍解析度準備；建議去背 PNG 或 SVG
  logo: { width: 600, height: 120, ratio: '5:1', displayHeight: 36, formats: 'PNG（去背）/ SVG / WebP' },
  // 首頁 Banner：2:1 橫幅，重要文字請放在中間 80% 範圍內
  banner: { width: 1200, height: 600, ratio: '2:1', formats: 'JPG / WebP' },
  // 商品圖：1:1 正方形
  product: { width: 800, height: 800, ratio: '1:1', formats: 'JPG / WebP' },
}
