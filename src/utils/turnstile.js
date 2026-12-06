// Cloudflare Turnstile：在結帳頁放一個驗證元件，送出訂單時取得一次性的 token
// 大多數客人不需要點任何東西（appearance: interaction-only，只有需要時才出現勾選框）
import { TURNSTILE_SITE_KEY } from '../config/security'
import { supabase } from '../lib/supabase'

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
let loading = null

function loadScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!loading)
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = SRC
      s.async = true
      s.onload = () => resolve(window.turnstile)
      s.onerror = () => {
        loading = null
        reject(new Error('真人驗證載入失敗，請檢查網路後重新整理'))
      }
      document.head.appendChild(s)
    })
  return loading
}

// 示範模式（沒接 Supabase）不需要驗證
export const turnstileEnabled = () => !!TURNSTILE_SITE_KEY && !!supabase

// 建立驗證元件；回傳 { getToken(), reset(), remove() }
export async function mountTurnstile(el) {
  const ts = await loadScript()
  let token = ''
  let waiters = []
  const settle = (v, err) => {
    waiters.forEach((w) => (err ? w.reject(err) : w.resolve(v)))
    waiters = []
  }
  const id = ts.render(el, {
    sitekey: TURNSTILE_SITE_KEY,
    appearance: 'interaction-only',
    language: 'zh-tw',
    callback: (t) => {
      token = t
      settle(t)
    },
    'expired-callback': () => (token = ''),
    'error-callback': () => {
      token = ''
      settle(null, new Error('真人驗證失敗，請稍後再按一次送出'))
    },
  })
  return {
    // 已經有 token 就直接用；否則等驗證完成（最多 30 秒）
    getToken() {
      if (token) return Promise.resolve(token)
      return new Promise((resolve, reject) => {
        waiters.push({ resolve, reject })
        setTimeout(() => reject(new Error('真人驗證逾時，請再按一次送出')), 30000)
      })
    },
    // token 只能用一次：送出後（不論成功失敗）都要重新取得
    reset() {
      token = ''
      ts.reset(id)
    },
    remove() {
      ts.remove(id)
    },
  }
}
