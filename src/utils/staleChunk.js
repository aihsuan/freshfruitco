// 網站更新後，程式檔會換新檔名；還開著舊頁面的人點下一頁時，會找不到舊檔案。
// 這時直接重新載入要去的那一頁，就會拿到新版（購物車、剛成立的訂單都存在手機上，不會不見）。
const KEY = 'ffc-stale-reload'
const PATTERNS = [
  /Unable to preload CSS/i,
  /valid JavaScript MIME type/i,
  /dynamically imported module/i,
  /Importing a module script failed/i,
  /module script/i,
]
export const isStaleChunk = (message) => PATTERNS.some((r) => r.test(String(message || '')))

// 正在重新載入：這時的錯誤已經處理了，不用再記到錯誤紀錄
let recovering = false
export const isRecovering = () => recovering

export function installStaleChunkReload(router) {
  router.onError((err, to) => {
    if (recovering || !isStaleChunk(err?.message) || navigator.onLine === false) return
    // 同一頁 20 秒內已經重新載入過還是失敗：不是舊檔案的問題，不再重試，避免一直重新整理
    try {
      const last = JSON.parse(sessionStorage.getItem(KEY) || 'null')
      if (last && last.path === to.fullPath && Date.now() - last.at < 20000) return
      sessionStorage.setItem(KEY, JSON.stringify({ path: to.fullPath, at: Date.now() }))
    } catch {
      return
    }
    recovering = true
    // 完成頁原本就是取代結帳頁，按上一頁才不會回到空的結帳頁
    if (to.name === 'done') location.replace(to.fullPath)
    else location.assign(to.fullPath)
  })
}
