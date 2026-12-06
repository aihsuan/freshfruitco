-- 線上付款改用 LINE Pay（取代原本預留的綠界）
-- 1. 團購設定的付款方式：ecpay 改為 linepay，先設為「關閉」
--    等 Edge Functions 部署好、測試付款成功後，再到後台「團購設定」打開
-- 2. 訂單新增 LINE Pay 交易欄位；付款成功與否由 Edge Function 向 LINE Pay 確認後寫入

update public.site_settings
set payment_methods = (payment_methods - 'ecpay') || jsonb_build_object(
  'linepay', jsonb_build_object(
    'enabled', false,
    'label', 'LINE Pay'
  )
)
where payment_methods ? 'ecpay' or not (payment_methods ? 'linepay');

alter table public.site_settings
  alter column payment_methods set default
    '{"cash": {"enabled": true, "label": "現金寄管理室"}, "linepay": {"enabled": true, "label": "LINE Pay"}}';

alter table public.orders
  add column if not exists linepay_transaction_id text,   -- LINE Pay 交易序號（19 位數，存成文字避免精度問題）
  add column if not exists linepay_order_ref text;        -- 每次送出付款請求用的唯一單號（重新付款會換新的）
