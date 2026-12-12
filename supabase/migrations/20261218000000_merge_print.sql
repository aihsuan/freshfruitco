-- 合併列印：團主手動把同一戶的幾筆訂單合併，只影響列印與出貨日（跟著較早的那天出貨）
-- 同一組的 merge_group 相同；空字串＝沒有合併。訂單本身、統計都不變
alter table public.orders add column if not exists merge_group text not null default '';
create index if not exists orders_merge_group_idx on public.orders (merge_group) where merge_group <> '';
