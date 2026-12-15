-- 蝦皮批次上架：記錄商品最後一次匯出到蝦皮範本的時間（後台可以篩選「未匯出蝦皮」）
alter table public.products add column if not exists shopee_exported_at timestamptz;
