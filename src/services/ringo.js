// 官網（ringofruit.com）的連線：用官網員工帳號登入，直接把商品寫進官網當草稿
// 登入狀態只存在記憶體（重新整理或關掉頁面就登出），不會留在這個網站的瀏覽器儲存空間。
// 團購後台是示範模式時，官網也用假的（不會連到真的官網）。
import { createClient } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { RINGO, slugify, uniqueSlug, productFields } from '../utils/ringo'

const demo = !supabase
let client = null
const ringo = () =>
  (client ||= createClient(RINGO.url, RINGO.key, {
    auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'ringo-admin' },
  }))

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let demoUser = null

// 登入官網；不是官網員工就登出並報錯。回傳 { email }
export async function ringoSignIn(email, password) {
  if (demo) {
    await wait(300)
    if (!email.includes('@') || password.length < 6) throw new Error('帳號或密碼錯誤')
    demoUser = { email }
    return demoUser
  }
  const { data, error } = await ringo().auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message === 'Invalid login credentials' ? '帳號或密碼錯誤' : error.message)
  const role = data.user?.app_metadata?.role
  if (!['staff', 'admin'].includes(role)) {
    await ringo().auth.signOut()
    throw new Error('這個帳號不是官網的員工帳號，不能新增商品')
  }
  return { email: data.user.email }
}

export async function ringoSignOut() {
  if (demo) {
    demoUser = null
    return
  }
  await ringo().auth.signOut()
}

const DEMO_COLLECTIONS = [
  { slug: 'products', name: '所有商品' },
  { slug: 'japan-fruits', name: '日本空運限定' },
  { slug: 'world-fruits', name: '各國當季水果' },
  { slug: 'fruit-gifts', name: '送禮推薦' },
  { slug: 'taiwan-fruits', name: '台灣精選水果' },
]

// 官網的商品系列（官網商品至少要選一個）
export async function ringoCollections() {
  if (demo) return DEMO_COLLECTIONS
  const { data, error } = await ringo().from('collections').select('slug, name').eq('is_active', true).order('sort_order')
  if (error) throw error
  return data
}

// 圖片轉成官網用的 JPG（最長邊 1600，和官網後台上傳時一樣；LINE 分享預覽不支援 WebP）
async function toJpeg(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('商品圖讀取失敗')
  const bmp = await createImageBitmap(await res.blob())
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  return new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85))
}

async function uploadImage(url, sku) {
  const blob = await toJpeg(url)
  const path = `import/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
  const { error } = await ringo()
    .storage.from(RINGO.bucket)
    .upload(path, blob, { cacheControl: '31536000, immutable', upsert: false, contentType: 'image/jpeg' })
  if (error) throw new Error('圖片上傳到官網失敗')
  const pub = ringo().storage.from(RINGO.bucket).getPublicUrl(path).data.publicUrl
  // 跟官網後台一樣記到照片集（失敗不影響匯入）
  ringo().from('media_assets').insert({ bucket: RINGO.bucket, path, url: pub, sku }).then(() => {}, () => {})
  return pub
}

// 把一組草稿建立成官網商品（直接上架）。onStep(文字) 回報進度。回傳官網商品 id
export async function importToRingo(draft, onStep = () => {}) {
  const ownSku = draft.sku.trim()
  const ownSlug = draft.slug.trim()
  if (demo) {
    onStep('上傳圖片…')
    await wait(400)
    if (ownSku === 'TAKEN') throw new Error(`SKU「${ownSku}」官網已經有商品在用`)
    return `demo-${Date.now().toString(36)}`
  }
  // 先檢查 SKU、網址代稱有沒有被用掉，避免圖片傳完才失敗
  onStep('檢查 SKU…')
  const sku = ownSku || `AUTO-${Date.now().toString(36).toUpperCase()}`
  if (ownSku) {
    const { data } = await ringo().from('products').select('id').eq('sku', ownSku).limit(1)
    if (data?.length) throw new Error(`SKU「${ownSku}」官網已經有商品在用`)
  }
  let slug = ownSlug
  if (ownSlug) {
    const { data } = await ringo().from('products').select('id').eq('slug', ownSlug).limit(1)
    if (data?.length) throw new Error(`網址代稱「${ownSlug}」官網已經有商品在用`)
  } else {
    const base = slugify(draft.name)
    const { data: same } = await ringo().from('products').select('slug').like('slug', `${base}%`)
    slug = uniqueSlug(base, new Set((same || []).map((r) => r.slug)))
  }
  const images = []
  for (const [i, it] of draft.items.entries()) {
    onStep(`上傳圖片 ${i + 1} / ${draft.items.length}`)
    images.push(await uploadImage(it.image_url, sku))
  }
  onStep('建立商品…')
  const { data: product, error } = await ringo()
    .from('products')
    .insert({ ...productFields(draft), slug, sku, image_url: images[0], images })
    .select('id')
    .single()
  if (error) throw new Error(`建立商品失敗：${error.message}`)
  if (draft.items.length > 1) {
    const rows = draft.items.map((it, i) => ({
      product_id: product.id,
      label: it.label.trim(),
      price: Number(it.price),
      image_url: images[i],
      sort_order: i,
      is_default: i === 0,
      is_active: true,
    }))
    const { error: e2 } = await ringo().from('product_variants').insert(rows)
    if (e2) {
      await ringo().from('products').delete().eq('id', product.id)
      throw new Error(`建立規格失敗：${e2.message}`)
    }
  }
  return product.id
}
