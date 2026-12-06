// 上傳前在瀏覽器裡把圖片裁切 / 縮放成規定尺寸（見 src/config/media.js）
// mode: 'cover' 置中裁切填滿（商品、Banner）；'contain' 完整縮放、保留透明背景（Logo）
export async function resizeImage(file, { width, height, output }, mode = 'cover') {
  if (!file.type.startsWith('image/')) throw new Error('請選擇圖片檔')
  let bitmap = await loadBitmap(file)
  // Logo：先裁掉四周留白，避免字在畫面上變得很小
  if (mode === 'contain') bitmap = trimMargins(bitmap)
  const sw = bitmap.width
  const sh = bitmap.height

  let cw = width
  let ch = height
  let sx = 0,
    sy = 0,
    sWidth = sw,
    sHeight = sh

  if (mode === 'cover') {
    const scale = Math.max(width / sw, height / sh)
    sWidth = width / scale
    sHeight = height / scale
    sx = (sw - sWidth) / 2
    sy = (sh - sHeight) / 2
  } else {
    const scale = Math.min(width / sw, height / sh, 1)
    cw = Math.round(sw * scale)
    ch = Math.round(sh * scale)
  }

  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, sx, sy, sWidth, sHeight, 0, 0, cw, ch)

  // 輸出格式：規格有指定就用指定的（例如分享圖用 JPG），否則 Logo 用 PNG、其他用 WebP
  const type = output || (mode === 'contain' ? 'image/png' : 'image/webp')
  if (type === 'image/jpeg') {
    // JPG 沒有透明，先鋪白底
    ctx.globalCompositeOperation = 'destination-over'
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, cw, ch)
  }
  const blob = await new Promise((r) => canvas.toBlob(r, type, 0.82))
  return { blob, width: cw, height: ch, original: { width: sw, height: sh } }
}

// 找出非透明、非接近白色的內容範圍，裁掉外圍留白（保留 2% 呼吸空間）
function trimMargins(img) {
  const w = img.width
  const h = img.height
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const { data } = ctx.getImageData(0, 0, w, h)
  let top = h, left = w, right = -1, bottom = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const a = data[i + 3]
      const white = data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245
      if (a > 10 && !white) {
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
    }
  }
  if (right < 0) return img // 整張空白就不處理
  const pad = Math.round(Math.max(right - left, bottom - top) * 0.02)
  left = Math.max(0, left - pad)
  top = Math.max(0, top - pad)
  right = Math.min(w - 1, right + pad)
  bottom = Math.min(h - 1, bottom + pad)
  const out = document.createElement('canvas')
  out.width = right - left + 1
  out.height = bottom - top + 1
  out.getContext('2d').drawImage(c, left, top, out.width, out.height, 0, 0, out.width, out.height)
  return out
}

function loadBitmap(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('無法讀取這張圖片'))
    img.src = URL.createObjectURL(file)
  })
}
