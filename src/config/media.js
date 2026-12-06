// 後台上傳圖片的規格（前台顯示與後台上傳提示共用這份設定）
export const MEDIA = {
  // 品牌 Logo：前台顯示高度 46px，以 3 倍解析度準備；建議去背 PNG
  // 上傳時會自動裁掉四周的透明 / 白色留白，讓字盡量放大
  logo: { width: 780, height: 156, ratio: '5:1', displayHeight: 46, formats: 'PNG（去背）/ WebP' },
  // 首頁 Banner：2:1 橫幅，重要文字請放在中間 80% 範圍內
  banner: { width: 1200, height: 600, ratio: '2:1', formats: 'JPG / WebP' },
  // 分享預覽圖：LINE 分享連結時是右側的正方形小圖，所以做成 1:1；
  // 上傳的圖會完整縮進正方形（不裁切），空白處補上圖片邊緣的顏色；一律存成 JPG（LINE 不一定支援 WebP）
  share: { width: 1200, height: 1200, ratio: '1:1', formats: 'JPG / PNG', output: 'image/jpeg' },
  // 商品圖：1:1 正方形
  product: { width: 800, height: 800, ratio: '1:1', formats: 'JPG / WebP' },
}
