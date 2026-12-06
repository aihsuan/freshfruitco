// 下單：先用 Cloudflare Turnstile 確認是真人，再建立訂單
// 呼叫：POST { payload（與資料庫 place_order 相同）, turnstile_token }  →  place_order 的回傳
// 需要的 Secrets（Supabase → Edge Functions → Secrets）：
//   TURNSTILE_SECRET_KEY（Cloudflare Turnstile 的 Secret Key）
//   ALLOWED_ORIGINS（與 LINE Pay 共用：允許的網站，逗號分隔）
// 部署時關閉「Verify JWT」（客人沒有登入）。
import { createClient } from 'npm:@supabase/supabase-js@2'

const env = (k: string) => Deno.env.get(k) ?? ''
const allowed = env('ALLOWED_ORIGINS').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean)

function cors(origin: string | null) {
  return {
    'Access-Control-Allow-Origin': origin && allowed.includes(origin) ? origin : allowed[0] ?? '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

const json = (body: unknown, status: number, origin: string | null) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), 'Content-Type': 'application/json' } })

async function verifyTurnstile(token: string, ip: string | null) {
  const form = new FormData()
  form.append('secret', env('TURNSTILE_SECRET_KEY'))
  form.append('response', token)
  if (ip) form.append('remoteip', ip)
  const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form })
  const data = await res.json()
  return data.success === true
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, origin)
  if (!origin || !allowed.includes(origin.replace(/\/+$/, ''))) return json({ error: '不允許的網站來源' }, 403, origin)
  if (!env('TURNSTILE_SECRET_KEY')) return json({ error: '下單驗證尚未設定' }, 500, origin)

  try {
    const { payload, turnstile_token } = await req.json()
    if (!payload || typeof payload !== 'object') return json({ error: '訂單資料不完整' }, 400, origin)
    if (!turnstile_token || typeof turnstile_token !== 'string') return json({ error: '請完成真人驗證後再送出' }, 400, origin)

    const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || null
    if (!(await verifyTurnstile(turnstile_token, ip))) {
      return json({ error: '真人驗證失敗或已逾時，請再按一次送出' }, 403, origin)
    }

    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
    const { data, error } = await db.rpc('place_order', { payload })
    // 資料庫的中文原因（已售完、未開放下單…）直接回給客人
    if (error) return json({ error: error.message || '訂單送出失敗' }, 400, origin)
    return json(data, 200, origin)
  } catch (e) {
    console.error(e)
    return json({ error: '訂單服務暫時無法使用，請稍後再試' }, 500, origin)
  }
})
