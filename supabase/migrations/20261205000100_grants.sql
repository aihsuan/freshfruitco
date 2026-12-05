-- 授權 API 角色使用資料表（新版 Supabase 專案不會自動授權）
-- 實際能讀寫哪些資料，仍由各表的 RLS 規則決定：
--   客人（anon）只能讀上架商品、Banner、團購設定；訂單與管理員資料一律讀不到

grant usage on schema public to anon, authenticated;

grant select on public.products to anon, authenticated;
grant insert, update, delete on public.products to authenticated;

grant select on public.banners to anon, authenticated;
grant insert, update, delete on public.banners to authenticated;

grant select on public.site_settings to anon, authenticated;
grant insert, update on public.site_settings to authenticated;

grant select, update, delete on public.orders to authenticated;

grant select on public.admins to authenticated;
