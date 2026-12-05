// 上傳前在瀏覽器裡把圖片裁切 / 縮放成規定尺寸（見 src/config/media.js）
// mode: 'cover' 置中裁切填滿（商品、Banner）；'contain' 完整縮放、保留透明背景（Logo）
export async function resizeImage(file, { width, height }, mode = 'cover') {
  if (!file.type.startsWith('image/')) throw new Error('請選擇圖片檔')
  const bitmap = await loadBitmap(file)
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

  const type = mode === 'contain' ? 'image/png' : 'image/webp'
  const blob = await new Promise((r) => canvas.toBlob(r, type, 0.82))
  return { blob, width: cw, height: ch, original: { width: sw, height: sh } }
}

function loadBitmap(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('無法讀取這張圖片'))
    img.src = URL.createObjectURL(file)
  })
}
