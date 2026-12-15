-- 匯入官網（ringofruit.com）：記錄商品匯入官網的時間、官網商品 id，以及官網用的商品介紹
-- （下次匯入同一個商品時直接帶入介紹，不用重寫）。寫入一樣只有管理員（沿用 products 的 RLS）。
alter table public.products add column if not exists web_exported_at timestamptz;
alter table public.products add column if not exists web_product_id text;
alter table public.products add column if not exists web_description text not null default '';
