-- 社區取貨、辦公室可以寄給其他收件人（例如送禮）
-- ・communities.allow_ship：每個社區一個開關，預設關閉；運費沿用該社區的 shipping_fee、free_zones
-- ・orders.ship_slot：希望送達時段（'' 不指定、am 上午、pm 下午）
-- ・寄給其他收件人的訂單：has_recipient = true、buyer_name 為 null；訂購人仍是戶別（或辦公室訂購人），
--   運費加在這張訂單的總金額，由訂購人付款

alter table public.communities add column if not exists allow_ship boolean not null default false;
alter table public.orders add column if not exists ship_slot text not null default '' check (ship_slot in ('', 'am', 'pm'));

-- ============ 下單（依社區） ============
-- payload: { community_slug, delivery_date, payment_method, note, items: [{ product_id, qty }],
--   格式 unit（社區取貨）：unit；格式 office（辦公室）：customer_name, deliver_by
--     社區有開「可寄給其他收件人」時，可加 has_recipient, recipient_*（同宅配）：這筆改用宅配寄出並計算運費
--   格式 delivery（宅配）：buyer_name, buyer_phone, buyer_city, buyer_district, buyer_address,
--                          has_recipient, recipient_name, recipient_phone, recipient_city, recipient_district, recipient_address
--   要寄送的訂單可加 ship_slot（希望送達時段）：am 上午／pm 下午 }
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
  v_slot text := '';
  ship_city text;
  ship_district text;
  fee integer := 0;
  v_unit text;
  v_sub text := '';
  v_name text;
  v_time text := '';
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
    -- 多個子社區共用時，必須選其中一個
    if jsonb_array_length(coalesce(c.sub_communities, '[]'::jsonb)) > 0 then
      v_sub := coalesce(trim(payload ->> 'sub_community'), '');
      if v_sub = '' then
        raise exception '請選擇社區名稱';
      end if;
      if not (c.sub_communities ? v_sub) then
        raise exception '這個社區名稱已不在選項中，請重新選擇';
      end if;
    end if;
  end if;

  -- 收件人：宅配可填不同收件人；社區取貨、辦公室要後台有開啟才可以寄給其他收件人
  if has_recipient then
    if not is_delivery and not c.allow_ship then
      raise exception '目前沒有提供寄給其他收件人，請取消勾選後再送出';
    end if;
    if coalesce(trim(payload ->> 'recipient_name'), '') = '' then raise exception '請填寫收件人姓名'; end if;
    if not public.valid_phone(payload ->> 'recipient_phone') then raise exception '請填寫正確的收件人電話'; end if;
    if coalesce(trim(payload ->> 'recipient_city'), '') = '' or coalesce(trim(payload ->> 'recipient_district'), '') = ''
       or coalesce(trim(payload ->> 'recipient_address'), '') = '' then
      raise exception '請填寫完整的收件人地址';
    end if;
    ship_city := payload ->> 'recipient_city';
    ship_district := payload ->> 'recipient_district';
  elsif is_delivery then
    ship_city := payload ->> 'buyer_city';
    ship_district := payload ->> 'buyer_district';
  end if;
  if is_delivery or has_recipient then
    -- 運費：免運地區（縣市＋區）免費，其他收社區設定的宅配費；以收件地址判斷
    fee := case when public.in_free_zone(c.free_zones, ship_city, ship_district) then 0 else coalesce(c.shipping_fee, 0) end;
    v_slot := case when payload ->> 'ship_slot' in ('am', 'pm') then payload ->> 'ship_slot' else '' end;
    v_time := ''; -- 宅配不能指定幾點前送達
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
    community, community_id, sub_community, customer_name, unit, delivery_date, payment_method, payment_label,
    items, subtotal, shipping_fee, total, payment_status, paid_at, status, payment_token, note, deliver_by,
    buyer_name, buyer_phone, buyer_city, buyer_district, buyer_address,
    has_recipient, recipient_name, recipient_phone, recipient_city, recipient_district, recipient_address, ship_slot
  ) values (
    c.name, c.id, v_sub,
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
    has_recipient,
    case when has_recipient then left(trim(payload ->> 'recipient_name'), 40) end,
    case when has_recipient then public.clean_phone(payload ->> 'recipient_phone') end,
    case when has_recipient then left(trim(payload ->> 'recipient_city'), 10) end,
    case when has_recipient then left(trim(payload ->> 'recipient_district'), 10) end,
    case when has_recipient then left(trim(payload ->> 'recipient_address'), 120) end,
    v_slot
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
-- 下單只能經過 Edge Function「place-order」（Turnstile 驗證），網頁不能直接呼叫
revoke all on function public.place_order(jsonb) from public, anon, authenticated;
grant execute on function public.place_order(jsonb) to service_role;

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
      'shipping_fee', c.shipping_fee, 'free_zones', c.free_zones,
      'allow_ship', c.allow_ship and c.order_form <> 'delivery',
      'tagline', c.tagline, 'share_image_url', c.share_image_url,
      'show_intro', c.show_intro, 'intro', case when c.show_intro then c.intro else '' end,
      'contact_phone', case when c.show_intro then c.contact_phone else '' end,
      'contact_line', case when c.show_intro then c.contact_line else '' end,
      'enable_lookup', c.enable_lookup,
      'sub_communities', case when c.order_form = 'unit' then c.sub_communities else '[]'::jsonb end
    ),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'spec', p.spec, 'category', p.category, 'image_url', p.image_url,
        'price', coalesce(cp.price, p.price),
        'stock_limit', coalesce(cp.stock_limit, p.stock_limit),
        'sold', cp.sold,
        'featured_rank', cp.featured_rank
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
  where upper(id) = norm_id and community_id = c.id and status <> 'awaiting_payment';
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
    'sub_community', o.sub_community,
    'customer_name', case when coalesce(o.unit, '') = '' and o.buyer_name is null then o.customer_name end,
    'deliver_by', o.deliver_by,
    'ship_slot', o.ship_slot,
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
