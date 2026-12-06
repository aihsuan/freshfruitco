// LINE Pay：建立付款請求，回傳付款網址
// 呼叫：POST { order_id, return_base（社區網址，例如 https://網址/lufu） }  →  { paymentUrl } 或 { paid: true }
// 需要的 Secrets（Supabase → Edge Functions → Secrets）：
//   LINEPAY_CHANNEL_ID、LINEPAY_CHANNEL_SECRET、LINEPAY_ENV（sandbox 或 production）、
//   ALLOWED_ORIGINS（允許付款後導回的網站，逗號分隔，例如 https://xxx.workers.dev,http://localhost:5173）
// 金額一律讀資料庫的訂單，不採信前端傳來的數字。
// 只處理「等待付款」(awaiting_payment) 的訂單；付款成功前不算正式訂單。
import { createClient } from 'npm:@supabase/supabase-js@2'

const env = (k: string) => Deno.env.get(k) ?? ''
// 去掉前後空白與結尾的 /，避免設定時多打一個斜線就比對不到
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

// ---- LINE Pay API（v4）----
async function sign(secret: string, msg: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg))
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
}

async function linePay(path: string, data: unknown) {
  const base = env('LINEPAY_ENV') === 'production' ? 'https://api-pay.line.me' : 'https://sandbox-api-pay.line.me'
  const secret = env('LINEPAY_CHANNEL_SECRET')
  const body = JSON.stringify(data)
  const nonce = crypto.randomUUID()
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-LINE-ChannelId': env('LINEPAY_CHANNEL_ID'),
      'X-LINE-Authorization-Nonce': nonce,
      'X-LINE-Authorization': await sign(secret, secret + path + body + nonce),
    },
    body,
  })
  // transactionId 是 19 位數字，先轉成字串再解析，避免精度遺失
  const text = (await res.text()).replace(/"transactionId"\s*:\s*(\d+)/g, '"transactionId":"$1"')
  return JSON.parse(text)
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, origin)

  try {
    const { order_id, return_base } = await req.json()
    if (!order_id || typeof order_id !== 'string') return json({ error: '缺少訂單編號' }, 400, origin)
    // return_base 可以帶社區路徑（例如 https://網址/lufu），只比對網域部分
    let base = ''
    try {
      const u = new URL(String(return_base))
      if (!allowed.includes(u.origin)) return json({ error: '不允許的網站來源' }, 400, origin)
      base = u.origin + u.pathname.replace(/\/+$/, '')
    } catch {
      return json({ error: '不允許的網站來源' }, 400, origin)
    }
    if (!env('LINEPAY_CHANNEL_ID') || !env('LINEPAY_CHANNEL_SECRET')) return json({ error: 'LINE Pay 尚未設定' }, 500, origin)

    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
    const { data: o, error } = await db.from('orders').select('*').eq('id', order_id).maybeSingle()
    if (error) throw error
    if (!o) return json({ error: '找不到訂單' }, 404, origin)
    if (o.payment_method !== 'linepay') return json({ error: '這筆訂單不是 LINE Pay 付款' }, 400, origin)
    if (o.payment_status === 'paid') return json({ paid: true }, 200, origin)
    if (o.status !== 'awaiting_payment') return json({ error: '付款已逾時或取消，請回購物車重新下單' }, 409, origin)

    // 每次付款請求用新的單號（LINE Pay 不接受重複的 orderId），方便客人取消後重新付款
    const ref = `${o.id}-${Date.now().toString(36)}`
    const products = (o.items as { product_id: string; name: string; qty: number; price: number }[]).map((i) => ({
      id: String(i.product_id),
      name: i.name,
      quantity: i.qty,
      price: i.price,
    }))
    // 宅配運費也列成一項，讓明細加總等於付款金額
    if (o.shipping_fee > 0) products.push({ id: 'shipping', name: '宅配運費', quantity: 1, price: o.shipping_fee })
    const result = await linePay('/v4/payments/request', {
      amount: o.total,
      currency: 'TWD',
      orderId: ref,
      packages: [{ id: '1', amount: o.total, name: o.community || 'FreshFruit', products }],
      redirectUrls: {
        confirmUrl: `${base}/done?pay=linepay&oid=${encodeURIComponent(o.id)}`,
        cancelUrl: `${base}/done?pay=cancel&oid=${encodeURIComponent(o.id)}`,
      },
    })
    if (result.returnCode !== '0000') {
      console.error('LINE Pay request failed', result.returnCode, result.returnMessage)
      await db.rpc('release_order', { p_order_id: o.id })
      return json({ error: `LINE Pay 付款建立失敗（${result.returnCode}）` }, 502, origin)
    }

    await db
      .from('orders')
      .update({ linepay_order_ref: ref, linepay_transaction_id: String(result.info.transactionId) })
      .eq('id', o.id)

    return json({ paymentUrl: result.info.paymentUrl.web, appUrl: result.info.paymentUrl.app }, 200, origin)
  } catch (e) {
    console.error(e)
    return json({ error: '付款服務暫時無法使用，請稍後再試' }, 500, origin)
  }
})
