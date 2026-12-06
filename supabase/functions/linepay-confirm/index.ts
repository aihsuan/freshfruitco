// LINE Pay：客人在 LINE Pay 授權後導回網站，由這裡向 LINE Pay 確認並請款
// 呼叫：POST { order_id, transaction_id }  →  { status: 'paid', order } 或 { status: 'failed', message }
// 只有 LINE Pay 確認成功（returnCode 0000）才會成立訂單（狀態改為待確認、標記已付款）；
// 失敗則取消並把保留的數量還回去。
// 需要的 Secrets 與 linepay-request 相同。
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
  const text = (await res.text()).replace(/"transactionId"\s*:\s*(\d+)/g, '"transactionId":"$1"')
  return JSON.parse(text)
}

Deno.serve(async (req) => {
  const origin = req.headers.get('origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors(origin) })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, origin)

  try {
    const { order_id, transaction_id } = await req.json()
    if (typeof order_id !== 'string' || !/^\d{1,25}$/.test(String(transaction_id ?? ''))) {
      return json({ status: 'failed', message: '付款資料不完整' }, 400, origin)
    }

    const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'))
    const { data: o, error } = await db.from('orders').select('*').eq('id', order_id).maybeSingle()
    if (error) throw error
    if (!o) return json({ status: 'failed', message: '找不到訂單' }, 404, origin)
    // 回傳訂單明細，讓完成頁不論在哪個瀏覽器打開都能顯示（付款可能從 LINE App 導回）
    const summary = {
      id: o.id,
      community: o.community,
      customer_name: o.customer_name,
      unit: o.unit,
      delivery_date: o.delivery_date,
      payment_method: o.payment_method,
      payment_label: o.payment_label,
      payment_status: 'paid',
      items: o.items,
      subtotal: o.subtotal,
      shipping_fee: o.shipping_fee,
      total: o.total,
      note: o.note,
      buyer_name: o.buyer_name,
      buyer_phone: o.buyer_phone,
      buyer_city: o.buyer_city,
      buyer_district: o.buyer_district,
      buyer_address: o.buyer_address,
      has_recipient: o.has_recipient,
      recipient_name: o.recipient_name,
      recipient_phone: o.recipient_phone,
      recipient_city: o.recipient_city,
      recipient_district: o.recipient_district,
      recipient_address: o.recipient_address,
    }
    if (o.payment_status === 'paid') return json({ status: 'paid', order: summary }, 200, origin)
    if (o.status !== 'awaiting_payment') {
      return json({ status: 'failed', message: '付款已逾時，訂單未成立，請重新下單' }, 200, origin)
    }

    // 交易序號必須是這筆訂單最近一次建立的付款，避免拿別筆交易來確認
    if (o.linepay_transaction_id !== String(transaction_id)) {
      return json({ status: 'failed', message: '付款資料與訂單不符' }, 400, origin)
    }

    const result = await linePay(`/v4/payments/${transaction_id}/confirm`, { amount: o.total, currency: 'TWD' })
    if (result.returnCode !== '0000') {
      console.error('LINE Pay confirm failed', result.returnCode, result.returnMessage)
      await db.rpc('release_order', { p_order_id: o.id })
      return json({ status: 'failed', message: `付款未完成（${result.returnCode}），訂單未成立` }, 200, origin)
    }

    // 付款成功 → 成立訂單
    const { error: upErr } = await db
      .from('orders')
      .update({ status: 'pending', payment_status: 'paid', paid_at: new Date().toISOString() })
      .eq('id', o.id)
      .eq('status', 'awaiting_payment')
    if (upErr) throw upErr
    return json({ status: 'paid', order: summary }, 200, origin)
  } catch (e) {
    console.error(e)
    return json({ status: 'failed', message: '付款確認暫時失敗，請稍後重新整理' }, 500, origin)
  }
})
