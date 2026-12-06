-- 多社區
-- ・communities：每個社區的名稱、網址代號、Logo、開放下單時間、出貨日期、付款方式
-- ・community_products：每個社區對每個商品的「是否顯示、團購價、販售數量、已售」
--   （價格、數量留空時沿用商品的預設值；已售各社區分開計算）
-- ・banners：community_id 為空＝所有社區共用；有值＝該社區專屬
-- ・orders：記錄所屬社區
-- 現有的團購設定與商品會搬到第一個社區（網址代號 lufu，可在後台修改）

-- ============ 社區 ============
create table public.communities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,30}$'
    and slug not in ('admin', 'cart', 'checkout', 'done', 'assets', 'api')),
  name text not null check (length(trim(name)) > 0),
  logo_url text not null default '',
  order_open_at timestamptz,
  order_close_at timestamptz,
  delivery_dates date[] not null default '{}',
  payment_methods jsonb not null default
    '{"cash": {"enabled": true, "label": "現金寄管理室"}, "linepay": {"enabled": false, "label": "LINE Pay"}}',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

insert into public.communities (slug, name, logo_url, order_open_at, order_close_at, delivery_dates, payment_methods)
select 'lufu', coalesce(nullif(trim(community_name), ''), '我的社區'), logo_url,
       order_open_at, order_close_at, delivery_dates, payment_methods
from public.site_settings where id = 1;

-- 保險：如果沒有 site_settings 也至少建立一個社區
insert into public.communities (slug, name)
select 'lufu', '我的社區'
where not exists (select 1 from public.communities);

alter table public.communities enable row level security;
create policy "communities: public read active" on public.communities
  for select to anon, authenticated using (is_active or (select public.is_admin()));
create policy "communities: admin insert" on public.communities
  for insert to authenticated with check ((select public.is_admin()));
create policy "communities: admin update" on public.communities
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "communities: admin delete" on public.communities
  for delete to authenticated using ((select public.is_admin()));
grant select on public.communities to anon, authenticated;
grant insert, update, delete on public.communities to authenticated;
grant select on public.communities to service_role;

-- ============ 各社區商品設定 ============
create table public.community_products (
  community_id uuid not null references public.communities (id) on delete cascade,
  product_id uuid not null references public.products (id) on delete cascade,
  is_visible boolean not null default true,
  price integer check (price is null or price > 0),             -- 空白＝沿用商品預設團購價
  stock_limit integer check (stock_limit is null or stock_limit >= 0), -- 空白＝沿用商品預設數量
  sold integer not null default 0 check (sold >= 0),
  primary key (community_id, product_id)
);

-- 現有商品搬到第一個社區：顯示狀態、數量、已售沿用原本的
insert into public.community_products (community_id, product_id, is_visible, price, stock_limit, sold)
select c.id, p.id, p.is_active, null, p.stock_limit, p.sold
from public.products p cross join (select id from public.communities order by created_at limit 1) c;

alter table public.community_products enable row level security;
create policy "community_products: admin read" on public.community_products
  for select to authenticated using ((select public.is_admin()));
create policy "community_products: admin insert" on public.community_products
  for insert to authenticated with check ((select public.is_admin()));
create policy "community_products: admin update" on public.community_products
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "community_products: admin delete" on public.community_products
  for delete to authenticated using ((select public.is_admin()));
grant select, insert, update, delete on public.community_products to authenticated;
grant select, update on public.community_products to service_role;

-- ============ Banner：共用或社區專屬 ============
alter table public.banners
  add column if not exists community_id uuid references public.communities (id) on delete cascade;

-- ============ 訂單：所屬社區 ============
alter table public.orders
  add column if not exists community_id uuid references public.communities (id);
update public.orders
set community_id = (select id from public.communities order by created_at limit 1)
where community_id is null;
create index if not exists orders_community_idx on public.orders (community_id, created_at);

-- ============ 前台：一次取得某社區的設定、商品、Banner ============
-- 只回傳顯示中的商品；價格、數量已套用該社區設定；不含成本
create or replace function public.get_storefront(p_slug text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select case when c.id is null then null else jsonb_build_object(
    'community', jsonb_build_object(
      'id', c.id, 'slug', c.slug, 'name', c.name, 'logo_url', c.logo_url,
      'order_open_at', c.order_open_at, 'order_close_at', c.order_close_at,
      'delivery_dates', c.delivery_dates, 'payment_methods', c.payment_methods
    ),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'spec', p.spec, 'category', p.category, 'image_url', p.image_url,
        'price', coalesce(cp.price, p.price),
        'stock_limit', coalesce(cp.stock_limit, p.stock_limit),
        'sold', cp.sold
      ) order by p.sort_order)
      from public.community_products cp
      join public.products p on p.id = cp.product_id
      where cp.community_id = c.id and cp.is_visible and p.is_active
    ), '[]'::jsonb),
    'banners', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'image_url', b.image_url, 'title', b.title, 'subtitle', b.subtitle, 'alt', b.alt
      ) order by (b.community_id is null) desc, b.sort_order)
      from public.banners b
      where b.community_id is null or b.community_id = c.id
    ), '[]'::jsonb)
  ) end
  from (select null) dummy
  left join public.communities c on c.slug = p_slug and c.is_active;
$$;
grant execute on function public.get_storefront(text) to anon, authenticated;

-- 預設社區（舊網址沒有代號時導向這裡）
create or replace function public.default_community_slug()
returns text
language sql stable security definer
set search_path = public
as $$
  select slug from public.communities where is_active order by sort_order, created_at limit 1;
$$;
grant execute on function public.default_community_slug() to anon, authenticated;

-- ============ 釋放訂單保留的數量（改為依社區） ============
create or replace function public.release_order(p_order_id text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  o public.orders;
  it jsonb;
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found or o.status <> 'awaiting_payment' then
    return;
  end if;
  for it in select * from jsonb_array_elements(o.items) loop
    update public.community_products
      set sold = greatest(0, sold - (it ->> 'qty')::integer)
      where community_id = o.community_id and product_id = (it ->> 'product_id')::uuid;
  end loop;
  update public.orders set status = 'cancelled' where id = o.id;
end;
$$;

-- ============ 下單（依社區） ============
-- payload: { community_slug, customer_name（選填）, unit, delivery_date, payment_method, items: [{ product_id, qty }] }
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  c public.communities;
  p public.products;
  cp public.community_products;
  item jsonb;
  pm jsonb;
  q integer;
  d date;
  unit_price integer;
  lim integer;
  lines jsonb := '[]'::jsonb;
  sum_total integer := 0;
  new_id text;
  today date := (now() at time zone 'Asia/Taipei')::date;
  is_linepay boolean := (payload ->> 'payment_method') = 'linepay';
  token uuid := case when (payload ->> 'payment_method') = 'linepay' then gen_random_uuid() end;
begin
  perform public.release_expired_payments();

  select * into c from public.communities where slug = payload ->> 'community_slug' and is_active;
  if not found then
    raise exception '找不到這個社區';
  end if;
  if (c.order_open_at is not null and now() < c.order_open_at)
     or (c.order_close_at is not null and now() > c.order_close_at) then
    raise exception '本期團購目前未開放下單';
  end if;

  if coalesce(trim(payload ->> 'unit'), '') = '' then
    raise exception '請填寫戶別';
  end if;

  d := (payload ->> 'delivery_date')::date;
  if d is null or d <= today or not (d = any (c.delivery_dates)) then
    raise exception '這個出貨日期無法選擇';
  end if;

  pm := c.payment_methods -> (payload ->> 'payment_method');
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
    -- 鎖住這個社區的商品設定，避免同時下單超賣
    select * into cp from public.community_products
      where community_id = c.id and product_id = p.id and is_visible
      for update;
    if not found then
      raise exception '有商品已下架，請回購物車確認';
    end if;
    unit_price := coalesce(cp.price, p.price);
    lim := coalesce(cp.stock_limit, p.stock_limit);
    if lim is not null and cp.sold + q > lim then
      if lim - cp.sold <= 0 then
        raise exception '「%」已售完，請回購物車調整', p.name;
      end if;
      raise exception '「%」只剩 % 份，請回購物車調整數量', p.name, lim - cp.sold;
    end if;
    update public.community_products set sold = sold + q
      where community_id = c.id and product_id = p.id;
    lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'price', unit_price, 'qty', q);
    sum_total := sum_total + unit_price * q;
  end loop;

  insert into public.orders (
    community, community_id, customer_name, unit, delivery_date, payment_method, payment_label,
    items, total, payment_status, paid_at, status, payment_token
  ) values (
    c.name, c.id,
    left(coalesce(trim(payload ->> 'customer_name'), ''), 40),
    left(trim(payload ->> 'unit'), 40),
    d,
    payload ->> 'payment_method',
    coalesce(pm ->> 'label', ''),
    lines,
    sum_total,
    'unpaid',
    null,
    case when is_linepay then 'awaiting_payment' else 'pending' end,
    token
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'total', sum_total,
    'payment_label', coalesce(pm ->> 'label', ''),
    'payment_status', 'unpaid',
    'payment_token', token
  );
exception
  when invalid_text_representation then
    raise exception '有商品已下架，請回購物車確認';
end;
$$;
revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- ============ 後台取消訂單（依社區還回數量） ============
create or replace function public.admin_cancel_order(p_order_id text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  o public.orders;
  it jsonb;
begin
  if not public.is_admin() then
    raise exception '沒有權限';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception '找不到訂單';
  end if;
  if o.status = 'cancelled' then
    return jsonb_build_object('id', o.id, 'status', o.status);
  end if;
  for it in select * from jsonb_array_elements(o.items) loop
    update public.community_products
      set sold = greatest(0, sold - (it ->> 'qty')::integer)
      where community_id = o.community_id and product_id = (it ->> 'product_id')::uuid;
  end loop;
  update public.orders set status = 'cancelled' where id = o.id;
  return jsonb_build_object('id', o.id, 'status', 'cancelled', 'payment_method', o.payment_method,
                            'payment_status', o.payment_status, 'total', o.total);
end;
$$;

-- ============ 後台修改訂單商品（依社區） ============
create or replace function public.admin_update_order_items(p_order_id text, p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  o public.orders;
  p public.products;
  cp public.community_products;
  it jsonb;
  old_qty jsonb := '{}'::jsonb;
  old_line jsonb := '{}'::jsonb;
  new_qty jsonb := '{}'::jsonb;
  lines jsonb := '[]'::jsonb;
  pid text;
  q integer;
  delta integer;
  lim integer;
  unit_price integer;
  new_total integer := 0;
begin
  if not public.is_admin() then
    raise exception '沒有權限';
  end if;
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception '找不到訂單';
  end if;
  if o.status in ('cancelled', 'awaiting_payment') then
    raise exception '這筆訂單不能修改';
  end if;
  if jsonb_typeof(p_items) <> 'array' then
    raise exception '商品資料格式不正確';
  end if;

  for it in select * from jsonb_array_elements(o.items) loop
    old_qty := old_qty || jsonb_build_object(it ->> 'product_id',
      coalesce((old_qty ->> (it ->> 'product_id'))::integer, 0) + (it ->> 'qty')::integer);
    old_line := old_line || jsonb_build_object(it ->> 'product_id', it);
  end loop;

  for it in select * from jsonb_array_elements(p_items) loop
    q := coalesce((it ->> 'qty')::integer, 0);
    if q < 0 or q > 99 then
      raise exception '商品數量不正確';
    end if;
    if q > 0 then
      new_qty := new_qty || jsonb_build_object(it ->> 'product_id',
        coalesce((new_qty ->> (it ->> 'product_id'))::integer, 0) + q);
    end if;
  end loop;

  if new_qty = '{}'::jsonb then
    raise exception '訂單至少要有一項商品；要整筆取消請用「取消訂單」';
  end if;

  for pid in select jsonb_object_keys(old_qty) union select jsonb_object_keys(new_qty) loop
    delta := coalesce((new_qty ->> pid)::integer, 0) - coalesce((old_qty ->> pid)::integer, 0);
    if delta = 0 then
      continue;
    end if;
    select * into p from public.products where id = pid::uuid;
    if not found then
      if delta > 0 then
        raise exception '有商品已被刪除，無法加入';
      end if;
      continue;
    end if;
    select * into cp from public.community_products
      where community_id = o.community_id and product_id = p.id for update;
    if not found then
      if delta > 0 then
        -- 這個社區原本沒有這個商品：建立設定（不在前台顯示）
        insert into public.community_products (community_id, product_id, is_visible, sold)
        values (o.community_id, p.id, false, 0);
        select * into cp from public.community_products
          where community_id = o.community_id and product_id = p.id for update;
      else
        continue;
      end if;
    end if;
    lim := coalesce(cp.stock_limit, p.stock_limit);
    if delta > 0 and lim is not null and cp.sold + delta > lim then
      raise exception '「%」只剩 % 份', p.name, greatest(lim - cp.sold, 0);
    end if;
    update public.community_products set sold = greatest(0, sold + delta)
      where community_id = o.community_id and product_id = p.id;
  end loop;

  for pid in select jsonb_object_keys(new_qty) loop
    q := (new_qty ->> pid)::integer;
    if old_line ? pid then
      unit_price := (old_line -> pid ->> 'price')::integer;
      lines := lines || jsonb_build_object('product_id', pid, 'name', old_line -> pid ->> 'name', 'price', unit_price, 'qty', q);
    else
      select * into p from public.products where id = pid::uuid;
      select * into cp from public.community_products where community_id = o.community_id and product_id = p.id;
      unit_price := coalesce(cp.price, p.price);
      lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'price', unit_price, 'qty', q);
    end if;
    new_total := new_total + unit_price * q;
  end loop;

  update public.orders set items = lines, total = new_total where id = o.id;
  return jsonb_build_object('id', o.id, 'items', lines, 'total', new_total, 'old_total', o.total);
exception
  when invalid_text_representation then
    raise exception '商品資料不正確';
end;
$$;
