// Cloudflare Turnstile（下單前的真人驗證）
// Site Key 是公開的，可以放在這裡；Secret Key 只放在 Supabase Secrets（TURNSTILE_SECRET_KEY），不要放進程式碼。
// 也可以用建置環境變數 VITE_TURNSTILE_SITE_KEY 覆蓋（設成空字串＝不啟用）。示範模式不會用到。
export const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '0x4AAAAAAGi9b0QiLDbNtg_G'
