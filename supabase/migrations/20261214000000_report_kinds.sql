-- 營運報表＋商品種類
-- 1) product_kinds：商品種類（蘋果、芭樂…），後台可新增；keywords 用來依商品名稱自動帶入
-- 2) orders.shipped_at：標記「已出貨」的時間，報表依這個日期歸屬月份
-- 3) orders.item_costs：標記已出貨當下的進貨成本（預購制，出貨時成本最準）；之後改成本不影響過去月份
-- 4) expenses：每月其他開支

-- ---------- 1. 商品種類 ----------
create table public.product_kinds (
  id text primary key default ('k' || substr(md5(gen_random_uuid()::text), 1, 8)),
  name text not null unique check (length(trim(name)) > 0),
  keywords text not null default '',   -- 其他寫法，用「、」分開，例如：蕃茄、小番茄
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.product_kinds enable row level security;
create policy "product_kinds: admin read" on public.product_kinds
  for select to authenticated using ((select public.is_admin()));
create policy "product_kinds: admin insert" on public.product_kinds
  for insert to authenticated with check ((select public.is_admin()));
create policy "product_kinds: admin update" on public.product_kinds
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "product_kinds: admin delete" on public.product_kinds
  for delete to authenticated using ((select public.is_admin()));
grant select, insert, update, delete on public.product_kinds to authenticated;

insert into public.product_kinds (name, keywords, sort_order) values
  ('蘋果', '', 0),
  ('芭樂', '番石榴', 1),
  ('番茄', '蕃茄', 2),
  ('柳丁', '柳橙', 3),
  ('柑橘', '蜜柑、椪柑、柑、橘', 4),
  ('草莓', '', 5),
  ('櫻桃', '', 6),
  ('柿子', '甜柿、柿餅、柿', 7),
  ('火龍果', '', 8),
  ('蓮霧', '', 9),
  ('鳳梨', '', 10),
  ('哈密瓜', '', 11),
  ('黃瓜', '', 12),
  ('葡萄', '', 13),
  ('芒果', '', 14),
  ('花生', '', 15);

alter table public.products
  add column kind text references public.product_kinds (id) on delete set null;

-- 既有商品依名稱自動帶入（符合的字越長越優先：「橘肉哈密瓜」是哈密瓜，不是柑橘）
update public.products p
set kind = (
  select k.id
  from public.product_kinds k
  cross join lateral unnest(array_append(string_to_array(k.keywords, '、'), k.name)) as w(word)
  where w.word <> '' and position(w.word in p.name) > 0
  order by length(w.word) desc, k.sort_order
  limit 1
);

-- ---------- 2、3. 出貨時間與當時成本 ----------
alter table public.orders add column shipped_at timestamptz;
alter table public.orders add column item_costs jsonb not null default '{}'::jsonb;
create index orders_shipped_at_idx on public.orders (shipped_at);

-- 訂單商品目前的進貨成本 { 商品 id: 成本 }；沒填成本的商品不會出現。成本是內部資料，只給下面兩個函式用
create function public.order_item_costs(p_items jsonb)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(pc.product_id::text, pc.cost), '{}'::jsonb)
  from public.product_costs pc
  where pc.cost is not null
    and pc.product_id::text in (select i ->> 'product_id' from jsonb_array_elements(p_items) i);
$$;
revoke all on function public.order_item_costs(jsonb) from public, anon, authenticated;

create function public.orders_ship_stamp()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.status = 'shipped' and old.status is distinct from 'shipped' then
    new.shipped_at := now();
    new.item_costs := public.order_item_costs(new.items);
  elsif new.status <> 'shipped' then
    new.shipped_at := null;
    new.item_costs := '{}'::jsonb;
  end if;
  return new;
end;
$$;
revoke all on function public.orders_ship_stamp() from public, anon, authenticated;
create trigger orders_ship_stamp
  before update of status on public.orders
  for each row execute function public.orders_ship_stamp();

-- 之前已標記出貨的訂單：沒有留下標記時間，用訂單的出貨日期代替；成本用目前的成本
update public.orders
set shipped_at = least(((delivery_date::date + time '12:00') at time zone 'Asia/Taipei'), now()),
    item_costs = public.order_item_costs(items)
where status = 'shipped';

-- 成本填錯時：把某段期間已出貨訂單的成本，改用目前的成本重算
create function public.admin_refresh_costs(p_from timestamptz, p_to timestamptz, p_community uuid default null)
returns integer
language plpgsql security definer
set search_path = public
as $$
declare
  n integer;
begin
  if not public.is_admin() then
    raise exception '沒有權限';
  end if;
  update public.orders
    set item_costs = item_costs || public.order_item_costs(items)
    where status = 'shipped' and shipped_at >= p_from and shipped_at < p_to
      and (p_community is null or community_id = p_community);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.admin_refresh_costs(timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.admin_refresh_costs(timestamptz, timestamptz, uuid) to authenticated;

-- ---------- 4. 其他開支 ----------
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  community_id uuid references public.communities (id) on delete set null,  -- null＝所有社區共用
  name text not null check (length(trim(name)) > 0),
  amount integer not null check (amount > 0),
  created_at timestamptz not null default now()
);
create index expenses_month_idx on public.expenses (month);
alter table public.expenses enable row level security;
create policy "expenses: admin read" on public.expenses
  for select to authenticated using ((select public.is_admin()));
create policy "expenses: admin insert" on public.expenses
  for insert to authenticated with check ((select public.is_admin()));
create policy "expenses: admin update" on public.expenses
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "expenses: admin delete" on public.expenses
  for delete to authenticated using ((select public.is_admin()));
grant select, insert, update, delete on public.expenses to authenticated;
