-- 商品分類：後台可新增、改名、排序、刪除
-- 沿用 products.category 欄位存分類代號；原本的三個分類保留原代號，既有商品不受影響

create table public.categories (
  id text primary key default ('c' || substr(md5(gen_random_uuid()::text), 1, 8)),
  name text not null check (length(trim(name)) > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

insert into public.categories (id, name, sort_order) values
  ('japan', '日本水果', 0),
  ('taiwan', '台灣水果', 1),
  ('gift', '禮盒', 2);

-- 拿掉原本寫死的三種分類限制，改成對應到 categories 表
alter table public.products drop constraint if exists products_category_check;
alter table public.products alter column category drop not null;
alter table public.products alter column category drop default;
alter table public.products
  add constraint products_category_fkey foreign key (category)
  references public.categories (id) on delete set null;   -- 刪除分類時，商品改為「未分類」

alter table public.categories enable row level security;
create policy "categories: public read" on public.categories
  for select to anon, authenticated using (true);
create policy "categories: admin insert" on public.categories
  for insert to authenticated with check ((select public.is_admin()));
create policy "categories: admin update" on public.categories
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "categories: admin delete" on public.categories
  for delete to authenticated using ((select public.is_admin()));

grant select on public.categories to anon, authenticated;
grant insert, update, delete on public.categories to authenticated;
