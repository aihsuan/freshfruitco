-- 辦公室訂購格式、月結與貨到付款
-- ・order_form 新增 office（辦公室）：訂購人必填、希望幾點前送達選填（24 小時制 HH:MM）
-- ・付款方式新增 monthly（月結）、cod（貨到付款），預設關閉，各社區在團購設定開啟
-- ・monthly_customers：各社區的月結客戶名單；只有名單上的客戶能選月結（下單時資料庫檢查）

alter table public.communities drop constraint if exists communities_order_form_check;
alter table public.communities
  add constraint communities_order_form_check check (order_form in ('unit', 'office', 'delivery'));

-- 既有社區補上兩種新的付款方式（預設關閉）
update public.communities
set payment_methods = payment_methods
  || case when payment_methods ? 'monthly' then '{}'::jsonb
          else '{"monthly": {"enabled": false, "label": "月結"}}'::jsonb end
  || case when payment_methods ? 'cod' then '{}'::jsonb
          else '{"cod": {"enabled": false, "label": "貨到付款"}}'::jsonb end;
alter table public.communities
  alter column payment_methods set default
    '{"cash": {"enabled": true, "label": "現金寄管理室"}, "linepay": {"enabled": false, "label": "LINE Pay"},
      "monthly": {"enabled": false, "label": "月結"}, "cod": {"enabled": false, "label": "貨到付款"}}';

alter table public.orders add column if not exists deliver_by text not null default ''
  check (deliver_by = '' or deliver_by ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

-- ---------- 月結名單 ----------
-- 比對用：去掉空白、-、括號，英文轉小寫（電話 0912-345-678 與 0912345678 視為相同）
create or replace function public.monthly_norm(p text)
returns text
language sql immutable
as $$
  select lower(regexp_replace(coalesce(p, ''), '[\s\-()]', '', 'g'));
$$;

create table public.monthly_customers (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities (id) on delete cascade,
  match_key text not null check (length(trim(match_key)) > 0),  -- 訂購人／戶別／電話（依社區格式）
  norm_key text generated always as (public.monthly_norm(match_key)) stored,
  company text not null default '',   -- 公司或部門
  phone text not null default '',     -- 聯絡電話
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (community_id, norm_key)
);
alter table public.monthly_customers enable row level security;
create policy "monthly: admin read" on public.monthly_customers
  for select to authenticated using ((select public.is_admin()));
create policy "monthly: admin insert" on public.monthly_customers
  for insert to authenticated with check ((select public.is_admin()));
create policy "monthly: admin update" on public.monthly_customers
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "monthly: admin delete" on public.monthly_customers
  for delete to authenticated using ((select public.is_admin()));
grant select, insert, update, delete on public.monthly_customers to authenticated;

-- 前台：只回答「這個人能不能用月結」，不會洩漏名單
create or replace function public.can_use_monthly(p_slug text, p_identifier text)
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  perform pg_sleep(0.2);
  return exists (
    select 1
    from public.monthly_customers m
    join public.communities c on c.id = m.community_id
    where c.slug = p_slug and c.is_active and m.norm_key = public.monthly_norm(p_identifier)
      and public.monthly_norm(p_identifier) <> ''
  );
end;
$$;
revoke all on function public.can_use_monthly(text, text) from public;
grant execute on function public.can_use_monthly(text, text) to anon, authenticated;

-- ============ 下單（依社區） ============
-- payload: { community_slug, delivery_date, payment_method, note, items: [{ product_id, qty }],
--   格式 unit（社區取貨）：unit
--   格式 delivery（宅配）：buyer_name, buyer_phone, buyer_city, buyer_district, buyer_address,
--                          has_recipient, recipient_name, recipient_phone, recipient_city, recipient_district, recipient_address }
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
  is_delivery boolean;
  has_recipient boolean := coalesce((payload ->> 'has_recipient')::boolean, false);
  ship_city text;
  ship_district text;
  fee integer := 0;
  v_unit text;
  v_name text;
  v_time text := '';
  monthly_key text;
begin
  perform public.release_expired_payments();

  select * into c from public.communities where slug = payload ->> 'community_slug' and is_active;
  if not found then
    raise exception '找不到這個社區';
  end if;
  if c.is_paused then
    raise exception '本期團購尚未開放';
  end if;
  if (c.order_open_at is not null and now() < c.order_open_at)
     or (c.order_close_at is not null and now() > c.order_close_at) then
    raise exception '本期團購目前未開放下單';
  end if;

  -- 訂購資訊：依社區格式檢查必填
  is_delivery := c.order_form = 'delivery';
  if is_delivery then
    if coalesce(trim(payload ->> 'buyer_name'), '') = '' then raise exception '請填寫訂購人姓名'; end if;
    if not public.valid_phone(payload ->> 'buyer_phone') then raise exception '請填寫正確的訂購人電話'; end if;
    if coalesce(trim(payload ->> 'buyer_city'), '') = '' or coalesce(trim(payload ->> 'buyer_district'), '') = ''
       or coalesce(trim(payload ->> 'buyer_address'), '') = '' then
      raise exception '請填寫完整的訂購人地址';
    end if;
    if has_recipient then
      if coalesce(trim(payload ->> 'recipient_name'), '') = '' then raise exception '請填寫收件人姓名'; end if;
      if not public.valid_phone(payload ->> 'recipient_phone') then raise exception '請填寫正確的收件人電話'; end if;
      if coalesce(trim(payload ->> 'recipient_city'), '') = '' or coalesce(trim(payload ->> 'recipient_district'), '') = ''
         or coalesce(trim(payload ->> 'recipient_address'), '') = '' then
        raise exception '請填寫完整的收件人地址';
      end if;
      ship_city := payload ->> 'recipient_city';
      ship_district := payload ->> 'recipient_district';
    else
      ship_city := payload ->> 'buyer_city';
      ship_district := payload ->> 'buyer_district';
    end if;
    -- 運費：免運地區（縣市＋區）免費，其他收社區設定的宅配費；以收件地址判斷
    fee := case when public.in_free_zone(c.free_zones, ship_city, ship_district) then 0 else coalesce(c.shipping_fee, 0) end;
    v_name := left(trim(payload ->> 'buyer_name'), 40);
    v_unit := '';
  elsif c.order_form = 'office' then
    -- 辦公室：訂購人必填、希望幾點前送達選填
    if coalesce(trim(payload ->> 'customer_name'), '') = '' then
      raise exception '請填寫訂購人';
    end if;
    v_name := left(trim(payload ->> 'customer_name'), 40);
    v_unit := '';
    v_time := coalesce(trim(payload ->> 'deliver_by'), '');
    if v_time <> '' and v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception '送達時間格式不正確';
    end if;
  else
    if coalesce(trim(payload ->> 'unit'), '') = '' then
      raise exception '請填寫戶別';
    end if;
    v_name := left(coalesce(trim(payload ->> 'customer_name'), ''), 40);
    v_unit := left(trim(payload ->> 'unit'), 40);
  end if;

  -- 月結：只有該社區月結名單上的客戶能用（辦公室比對訂購人、社區取貨比對戶別、宅配比對電話）
  if payload ->> 'payment_method' = 'monthly' then
    monthly_key := case
      when c.order_form = 'office' then v_name
      when c.order_form = 'delivery' then payload ->> 'buyer_phone'
      else v_unit
    end;
    if not exists (
      select 1 from public.monthly_customers m
      where m.community_id = c.id and m.norm_key = public.monthly_norm(monthly_key)
    ) then
      raise exception '這位客戶不在月結名單，請改選其他付款方式';
    end if;
  end if;

  -- 出貨日期：限定日期＝後台設定的日期；不限日期＝明天起到設定的天數內
  d := (payload ->> 'delivery_date')::date;
  if d is null then
    raise exception '請選擇出貨日期';
  end if;
  if c.date_mode = 'open' then
    if d < today + c.open_date_from or d > today + c.open_date_to then
      raise exception '這個出貨日期無法選擇';
    end if;
  elsif d <= today or not (d = any (c.delivery_dates)) then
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
    items, subtotal, shipping_fee, total, payment_status, paid_at, status, payment_token, note, deliver_by,
    buyer_name, buyer_phone, buyer_city, buyer_district, buyer_address,
    has_recipient, recipient_name, recipient_phone, recipient_city, recipient_district, recipient_address
  ) values (
    c.name, c.id,
    v_name,
    v_unit,
    d,
    payload ->> 'payment_method',
    coalesce(pm ->> 'label', ''),
    lines,
    sum_total,
    fee,
    sum_total + fee,
    'unpaid',
    null,
    case when is_linepay then 'awaiting_payment' else 'pending' end,
    token,
    left(coalesce(trim(payload ->> 'note'), ''), 300),
    v_time,
    case when is_delivery then left(trim(payload ->> 'buyer_name'), 40) end,
    case when is_delivery then public.clean_phone(payload ->> 'buyer_phone') end,
    case when is_delivery then left(trim(payload ->> 'buyer_city'), 10) end,
    case when is_delivery then left(trim(payload ->> 'buyer_district'), 10) end,
    case when is_delivery then left(trim(payload ->> 'buyer_address'), 120) end,
    is_delivery and has_recipient,
    case when is_delivery and has_recipient then left(trim(payload ->> 'recipient_name'), 40) end,
    case when is_delivery and has_recipient then public.clean_phone(payload ->> 'recipient_phone') end,
    case when is_delivery and has_recipient then left(trim(payload ->> 'recipient_city'), 10) end,
    case when is_delivery and has_recipient then left(trim(payload ->> 'recipient_district'), 10) end,
    case when is_delivery and has_recipient then left(trim(payload ->> 'recipient_address'), 120) end
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'subtotal', sum_total,
    'shipping_fee', fee,
    'total', sum_total + fee,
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



-- ============ 前台訂單查詢 ============
-- 社區取貨：訂單編號＋戶別；辦公室、宅配：訂單編號＋訂購人姓名（比對時忽略空白、大小寫）
-- 回傳的個資會遮蔽（電話只露頭尾、地址只到區），查不到時一律回傳 null
create or replace function public.lookup_order(p_slug text, p_order_id text, p_identifier text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  c public.communities;
  o public.orders;
  norm_id text := upper(regexp_replace(coalesce(p_order_id, ''), '\s', '', 'g'));
  norm_key text := lower(regexp_replace(coalesce(p_identifier, ''), '\s', '', 'g'));
  mask_phone text;
  ship_city text;
  ship_district text;
begin
  -- 稍微放慢，降低被大量猜測的速度
  perform pg_sleep(0.4);
  select * into c from public.communities where slug = p_slug and is_active and enable_lookup;
  if not found or norm_id = '' or norm_key = '' then
    return null;
  end if;
  select * into o from public.orders
  where id = norm_id and community_id = c.id and status <> 'awaiting_payment';
  if not found then
    return null;
  end if;
  if c.order_form = 'delivery' or o.buyer_name is not null then
    if lower(regexp_replace(coalesce(o.buyer_name, ''), '\s', '', 'g')) <> norm_key then
      return null;
    end if;
  elsif coalesce(o.unit, '') = '' then
    -- 辦公室格式：比對訂購人
    if lower(regexp_replace(coalesce(o.customer_name, ''), '\s', '', 'g')) <> norm_key then
      return null;
    end if;
  else
    if lower(regexp_replace(coalesce(o.unit, ''), '\s', '', 'g')) <> norm_key then
      return null;
    end if;
  end if;

  ship_city := case when o.has_recipient then o.recipient_city else o.buyer_city end;
  ship_district := case when o.has_recipient then o.recipient_district else o.buyer_district end;
  mask_phone := case
    when coalesce(o.buyer_phone, '') = '' then ''
    when length(o.buyer_phone) >= 7 then left(o.buyer_phone, 4) || repeat('•', length(o.buyer_phone) - 7) || right(o.buyer_phone, 3)
    else '•••'
  end;

  return jsonb_build_object(
    'id', o.id,
    'created_at', o.created_at,
    'status', o.status,
    'payment_status', o.payment_status,
    'payment_label', o.payment_label,
    'delivery_date', o.delivery_date,
    'unit', o.unit,
    'customer_name', case when coalesce(o.unit, '') = '' and o.buyer_name is null then o.customer_name end,
    'deliver_by', o.deliver_by,
    'buyer_name', o.buyer_name,
    'buyer_phone', mask_phone,
    'ship_area', coalesce(ship_city, '') || coalesce(ship_district, ''),
    'items', o.items,
    'subtotal', coalesce(o.subtotal, o.total),
    'shipping_fee', o.shipping_fee,
    'total', o.total
  );
end;
$$;
revoke all on function public.lookup_order(text, text, text) from public;
grant execute on function public.lookup_order(text, text, text) to anon, authenticated;
