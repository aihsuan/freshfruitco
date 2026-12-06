-- 下單一律經過 Edge Function「place-order」（先做 Cloudflare Turnstile 人機驗證）
-- ⚠ 要在 place-order 部署好、新版前台上線之後才執行；之後網頁不能再直接呼叫 place_order
revoke execute on function public.place_order(jsonb) from public, anon, authenticated;
grant execute on function public.place_order(jsonb) to service_role;
