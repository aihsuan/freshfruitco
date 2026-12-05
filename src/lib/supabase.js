import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// 還沒設定環境變數時回傳 null，前台會改用 src/data/products.js 的示範資料
export const supabase = url && anonKey ? createClient(url, anonKey) : null
