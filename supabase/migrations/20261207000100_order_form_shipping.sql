-- 社區設定擴充：
-- ・is_paused：手動暫停團購（不論時間，前台照常顯示商品但不能下單）
-- ・order_form：訂購資訊格式 unit（社區取貨：戶別）／delivery（宅配：訂購人姓名電話地址、可填不同收件人）
-- ・date_mode：fixed（限定日期，客人從後台設定的日期選）／open（不限日期，明天起到 N 天內自選）
-- ・shipping_fee、free_zones：宅配運費與免運地區（縣市＋區）
-- 訂單新增：訂購人、收件人、備註、商品小計、運費

alter table public.communities
  add column if not exists is_paused boolean not null default false,
  add column if not exists order_form text not null default 'unit' check (order_form in ('unit', 'delivery')),
  add column if not exists date_mode text not null default 'fixed' check (date_mode in ('fixed', 'open')),
  add column if not exists open_date_from integer not null default 1 check (open_date_from between 0 and 60),
  add column if not exists open_date_to integer not null default 10 check (open_date_to between 0 and 120),
  add column if not exists shipping_fee integer not null default 200 check (shipping_fee >= 0),
  add column if not exists free_zones jsonb not null default
    '{"臺中市": ["大里區", "霧峰區", "烏日區", "太平區", "南屯區", "西屯區", "西區", "中區", "東區", "北區", "南區", "北屯區"]}';

alter table public.orders
  add column if not exists subtotal integer,
  add column if not exists shipping_fee integer not null default 0 check (shipping_fee >= 0),
  add column if not exists note text not null default '',
  add column if not exists buyer_name text,
  add column if not exists buyer_phone text,
  add column if not exists buyer_city text,
  add column if not exists buyer_district text,
  add column if not exists buyer_address text,
  add column if not exists has_recipient boolean not null default false,
  add column if not exists recipient_name text,
  add column if not exists recipient_phone text,
  add column if not exists recipient_city text,
  add column if not exists recipient_district text,
  add column if not exists recipient_address text;
update public.orders set subtotal = total where subtotal is null;
create index if not exists orders_buyer_phone_idx on public.orders (buyer_phone);

-- ---------- 工具：電話整理與檢查（手機或市話） ----------
-- 去掉空白、-、括號；+886 開頭轉成 0
create or replace function public.clean_phone(p text)
returns text
language sql immutable
as $$
  select regexp_replace(regexp_replace(coalesce(p, ''), '[\s\-()]', '', 'g'), '^\+?886', '0');
$$;

-- 0 開頭、共 9～10 碼數字（市話含區碼 9～10 碼、手機 10 碼），市話分機用 # 可以略過不檢查
create or replace function public.valid_phone(p text)
returns boolean
language sql immutable
as $$
  select public.clean_phone(split_part(coalesce(p, ''), '#', 1)) ~ '^0[0-9]{8,9}$';
$$;

-- 免運地區比對：「台」「臺」視為相同
create or replace function public.in_free_zone(zones jsonb, city text, district text)
returns boolean
language sql immutable
as $$
  select exists (
    select 1
    from jsonb_each(coalesce(zones, '{}'::jsonb)) z(k, v), jsonb_array_elements_text(z.v) dd
    where replace(z.k, '台', '臺') = replace(coalesce(city, ''), '台', '臺')
      and dd = coalesce(district, '')
  );
$$;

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
      'delivery_dates', c.delivery_dates, 'payment_methods', c.payment_methods,
      'is_paused', c.is_paused, 'order_form', c.order_form, 'date_mode', c.date_mode,
      'open_date_from', c.open_date_from, 'open_date_to', c.open_date_to,
      'shipping_fee', c.shipping_fee, 'free_zones', c.free_zones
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
  else
    if coalesce(trim(payload ->> 'unit'), '') = '' then
      raise exception '請填寫戶別';
    end if;
    v_name := left(coalesce(trim(payload ->> 'customer_name'), ''), 40);
    v_unit := left(trim(payload ->> 'unit'), 40);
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
    items, subtotal, shipping_fee, total, payment_status, paid_at, status, payment_token, note,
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

  -- 運費不變，總計＝新商品小計＋原本運費
  update public.orders
    set items = lines, subtotal = new_total, total = new_total + coalesce(o.shipping_fee, 0)
    where id = o.id;
  return jsonb_build_object('id', o.id, 'items', lines, 'subtotal', new_total,
                            'total', new_total + coalesce(o.shipping_fee, 0), 'old_total', o.total);
exception
  when invalid_text_representation then
    raise exception '商品資料不正確';
end;
$$;
