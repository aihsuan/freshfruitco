// 後台登入
// ・接上 Supabase 後：使用 Supabase Auth（Email + 密碼），帳號在 Supabase 後台建立。
//   真正的資料保護要靠資料表的 RLS 規則，這裡的頁面守門只是介面上的阻擋。
// ・示範模式（未設定 Supabase）：密碼讀取 .env.local 的 VITE_DEMO_ADMIN_PASSWORD。
//   這個密碼會被打包進前端程式碼，只適合本機示範，不能當成正式保護。
import { supabase } from '../lib/supabase'

const DEMO_KEY = 'ffc-admin-session'
const demoPassword = import.meta.env.VITE_DEMO_ADMIN_PASSWORD || ''

export const authMode = supabase ? 'supabase' : 'demo'
export const demoReady = !!demoPassword

export async function isSignedIn() {
  if (supabase) {
    const { data } = await supabase.auth.getSession()
    if (!data.session) return false
    return await checkAdmin()
  }
  return sessionStorage.getItem(DEMO_KEY) === '1'
}

export async function signIn(email, password) {
  if (supabase) {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw new Error('帳號或密碼錯誤')
    adminCache = null
    if (!(await checkAdmin())) {
      await supabase.auth.signOut()
      throw new Error('這個帳號沒有後台權限')
    }
    return
  }
  if (!demoPassword) throw new Error('示範模式尚未設定後台密碼')
  await new Promise((r) => setTimeout(r, 400))
  if (password !== demoPassword) throw new Error('密碼錯誤')
  sessionStorage.setItem(DEMO_KEY, '1')
}

// 確認登入的帳號在 admins 表裡（結果快取到登出為止）
let adminCache = null
async function checkAdmin() {
  if (adminCache !== null) return adminCache
  const { data, error } = await supabase.rpc('is_admin')
  adminCache = !error && data === true
  return adminCache
}

export async function signOut() {
  adminCache = null
  if (supabase) await supabase.auth.signOut()
  sessionStorage.removeItem(DEMO_KEY)
}
