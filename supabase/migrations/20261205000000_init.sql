-- FreshFruit 社區團購：初始資料庫結構
-- 資料表：admins、products、banners、site_settings（單列）、orders
-- 安全原則：
--   ・客人（未登入）只能讀上架商品、Banner、團購設定，並透過 place_order() 下單
--   ・訂單金額由資料庫依商品現價重新計算，不採信前端送來的價格
--   ・只有 admins 表內的帳號能讀訂單、改商品與設定、上傳圖片

-- ---------- 後台管理員 ----------
create table public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
create policy "admins: read own row" on public.admins
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- 商品 ----------
create table public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  spec text not null default '',
  price integer not null check (price > 0),
  category text not null default 'taiwan' check (category in ('japan', 'taiwan', 'gift')),
  image_url text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.products enable row level security;
create policy "products: public reads active" on public.products
  for select to anon, authenticated using (is_active or (select public.is_admin()));
create policy "products: admin insert" on public.products
  for insert to authenticated with check ((select public.is_admin()));
create policy "products: admin update" on public.products
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "products: admin delete" on public.products
  for delete to authenticated using ((select public.is_admin()));

-- ---------- Banner ----------
create table public.banners (
  id uuid primary key default gen_random_uuid(),
  image_url text not null,
  title text not null default '',
  subtitle text not null default '',
  alt text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.banners enable row level security;
create policy "banners: public read" on public.banners
  for select to anon, authenticated using (true);
create policy "banners: admin insert" on public.banners
  for insert to authenticated with check ((select public.is_admin()));
create policy "banners: admin update" on public.banners
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "banners: admin delete" on public.banners
  for delete to authenticated using ((select public.is_admin()));

-- ---------- 團購設定（只有一列，id 固定為 1） ----------
create table public.site_settings (
  id integer primary key default 1 check (id = 1),
  logo_url text not null default '',
  community_name text not null default '',
  order_open_at timestamptz,
  order_close_at timestamptz,
  delivery_dates date[] not null default '{}',
  payment_methods jsonb not null default
    '{"cash": {"enabled": true, "label": "現金寄管理室"}, "ecpay": {"enabled": true, "label": "綠界付款"}}',
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
create policy "settings: public read" on public.site_settings
  for select to anon, authenticated using (true);
create policy "settings: admin insert" on public.site_settings
  for insert to authenticated with check ((select public.is_admin()));
create policy "settings: admin update" on public.site_settings
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- 預設設定：今天起開放兩週，接下來兩週的週三、週六出貨
insert into public.site_settings (id, community_name, order_open_at, order_close_at, delivery_dates)
values (
  1,
  '示例社區',
  now(),
  now() + interval '14 days',
  array(
    select d::date
    from generate_series((now() at time zone 'Asia/Taipei')::date + 1, (now() at time zone 'Asia/Taipei')::date + 14, interval '1 day') d
    where extract(dow from d) in (3, 6)
  )
);

-- ---------- 訂單 ----------
create sequence public.order_no_seq;
create table public.orders (
  id text primary key default 'FF' || lpad(nextval('public.order_no_seq')::text, 5, '0'),
  created_at timestamptz not null default now(),
  community text not null,
  customer_name text not null,
  unit text not null,
  delivery_date date not null,
  payment_method text not null,
  payment_label text not null default '',
  items jsonb not null,
  total integer not null check (total >= 0),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'shipped')),
  -- 付款狀態：現金寄管理室視為已付款；綠界要等付款成功回傳後才改成 paid
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'paid')),
  paid_at timestamptz
);
create index orders_created_at_idx on public.orders (created_at);
create index orders_delivery_date_idx on public.orders (delivery_date);
alter table public.orders enable row level security;
-- 客人不能直接讀寫訂單，只能透過 place_order()
create policy "orders: admin read" on public.orders
  for select to authenticated using ((select public.is_admin()));
create policy "orders: admin update" on public.orders
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "orders: admin delete" on public.orders
  for delete to authenticated using ((select public.is_admin()));

-- 下單：檢查開放時間、出貨日期、付款方式，並用商品現價重新計算金額
-- payload: { customer_name, unit, delivery_date, payment_method, items: [{ product_id, qty }] }
-- 回傳：{ id, total, payment_label }
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  s public.site_settings;
  p public.products;
  item jsonb;
  pm jsonb;
  q integer;
  d date;
  lines jsonb := '[]'::jsonb;
  sum_total integer := 0;
  new_id text;
  today date := (now() at time zone 'Asia/Taipei')::date;
begin
  select * into s from public.site_settings where id = 1;
  if not found then
    raise exception '團購尚未設定';
  end if;
  if (s.order_open_at is not null and now() < s.order_open_at)
     or (s.order_close_at is not null and now() > s.order_close_at) then
    raise exception '本期團購目前未開放下單';
  end if;

  if coalesce(trim(payload ->> 'customer_name'), '') = '' or coalesce(trim(payload ->> 'unit'), '') = '' then
    raise exception '請填寫訂購人與戶別';
  end if;

  d := (payload ->> 'delivery_date')::date;
  if d is null or d <= today or not (d = any (s.delivery_dates)) then
    raise exception '這個出貨日期無法選擇';
  end if;

  pm := s.payment_methods -> (payload ->> 'payment_method');
  if pm is null or coalesce((pm ->> 'enabled')::boolean, false) = false then
    raise exception '這個付款方式目前無法使用';
  end if;

  if jsonb_typeof(payload -> 'items') <> 'array' or jsonb_array_length(payload -> 'items') = 0 then
    raise exception '購物車是空的';
  end if;
  if jsonb_array_length(payload -> 'items') > 50 then
    raise exception '商品項目過多';
  end if;

  for item in select * from jsonb_array_elements(payload -> 'items') loop
    q := (item ->> 'qty')::integer;
    if q is null or q < 1 or q > 99 then
      raise exception '商品數量不正確';
    end if;
    select * into p from public.products where id = (item ->> 'product_id')::uuid and is_active;
    if not found then
      raise exception '有商品已下架，請回購物車確認';
    end if;
    lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'price', p.price, 'qty', q);
    sum_total := sum_total + p.price * q;
  end loop;

  insert into public.orders (community, customer_name, unit, delivery_date, payment_method, payment_label, items, total, payment_status, paid_at)
  values (
    s.community_name,
    left(trim(payload ->> 'customer_name'), 40),
    left(trim(payload ->> 'unit'), 40),
    d,
    payload ->> 'payment_method',
    coalesce(pm ->> 'label', ''),
    lines,
    sum_total,
    case when payload ->> 'payment_method' = 'cash' then 'paid' else 'unpaid' end,
    case when payload ->> 'payment_method' = 'cash' then now() end
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'total', sum_total,
    'payment_label', coalesce(pm ->> 'label', ''),
    'payment_status', case when payload ->> 'payment_method' = 'cash' then 'paid' else 'unpaid' end
  );
exception
  when invalid_text_representation then
    raise exception '有商品已下架，請回購物車確認';
end;
$$;
revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- ---------- 圖片儲存空間 ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "media: admin upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'media' and (select public.is_admin()));
create policy "media: admin update" on storage.objects
  for update to authenticated using (bucket_id = 'media' and (select public.is_admin()));
create policy "media: admin delete" on storage.objects
  for delete to authenticated using (bucket_id = 'media' and (select public.is_admin()));
