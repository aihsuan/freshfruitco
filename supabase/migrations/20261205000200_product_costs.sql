-- 商品成本與蝦皮售價：只給後台試算毛利用，前台（客人）完全讀不到
-- 放在獨立資料表，因為 products 表客人可以讀，若把成本放在同一表會被查到

create table public.product_costs (
  product_id uuid primary key references public.products (id) on delete cascade,
  cost numeric(10, 2) check (cost is null or cost >= 0),   -- 進貨成本（每單位，可有小數）
  shopee_price integer check (shopee_price is null or shopee_price > 0),  -- 蝦皮售價
  updated_at timestamptz not null default now()
);

alter table public.product_costs enable row level security;

create policy "costs: admin read" on public.product_costs
  for select to authenticated using ((select public.is_admin()));
create policy "costs: admin insert" on public.product_costs
  for insert to authenticated with check ((select public.is_admin()));
create policy "costs: admin update" on public.product_costs
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "costs: admin delete" on public.product_costs
  for delete to authenticated using ((select public.is_admin()));

-- 只授權給登入者（實際仍要通過上面 is_admin 規則）；anon 完全不授權
grant select, insert, update, delete on public.product_costs to authenticated;
