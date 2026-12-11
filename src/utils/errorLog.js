// 錯誤紀錄：前台發生的錯誤送到資料庫（client_errors），後台「團購設定 → 錯誤紀錄」可以看
// 不記錄個人資料：只送錯誤訊息、頁面路徑（不含 ?後面的參數）、社區代號、瀏覽器型號
import { supabase } from '../lib/supabase'
import { isRecovering, isStaleChunk } from './staleChunk'

// 與網站無關、或瀏覽器外掛造成的雜訊
const NOISE = [/ResizeObserver loop/i, /^Script error\.?$/i, /extension:\/\//i, /Load failed$/i]
let sentThisPage = 0

export function logError(message, kind = 'error') {
  const msg = String(message || '').slice(0, 500)
  if (!msg || NOISE.some((r) => r.test(msg))) return
  if (isRecovering() && isStaleChunk(msg)) return // 網站剛更新，已自動重新載入
  if (!supabase) {
    console.warn('[錯誤紀錄]', kind, msg)
    return
  }
  if (++sentThisPage > 20) return // 同一頁最多送 20 筆，避免無限迴圈灌爆
  const seg = location.pathname.split('/').filter(Boolean)[0] || ''
  supabase
    .rpc('log_client_error', {
      p: {
        kind,
        message: msg,
        page: location.pathname,
        community_slug: seg === 'admin' ? '' : seg,
        user_agent: navigator.userAgent,
      },
    })
    .then(() => {}, () => {})
}

export function installErrorLog(app) {
  app.config.errorHandler = (err, _vm, info) => {
    console.error(err)
    logError(`${err?.message || err}（${info}）`)
  }
  window.addEventListener('error', (e) => logError(e.message || e.error?.message))
  window.addEventListener('unhandledrejection', (e) => logError(e.reason?.message || String(e.reason)))
}
