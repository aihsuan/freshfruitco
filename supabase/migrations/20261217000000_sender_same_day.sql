-- 1) 寄給其他收件人的訂單（社區取貨、辦公室）加寄件人姓名、電話；訂單與運費仍算在訂購的戶別
-- 2) 限定日期：後台設定的出貨日期，當天也可以選（原本只能選明天以後）

alter table public.orders add column if not exists sender_name text not null default '';
alter table public.orders add column if not exists sender_phone text not null default '';

-- ============ 下單（依社區） ============
-- payload: { community_slug, delivery_date, payment_method, note, items: [{ product_id, qty }],
--   格式 unit（社區取貨）：unit；格式 office（辦公室）：customer_name, deliver_by
--     社區有開「可寄給其他收件人」時，可加 has_recipient, recipient_*（同宅配）、sender_name, sender_phone（寄件人）：這筆改用宅配寄出並計算運費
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

  -- 出貨日期：限定日期＝後台設定的日期（含當天）；不限日期＝明天起到設定的天數內
  d := (payload ->> 'delivery_date')::date;
  if d is null then
    raise exception '請選擇出貨日期';
  end if;
  if c.date_mode = 'open' then
    if d < today + c.open_date_from or d > today + c.open_date_to then
      raise exception '這個出貨日期無法選擇';
    end if;
  elsif d < today or not (d = any (c.delivery_dates)) then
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
    has_recipient, recipient_name, recipient_phone, recipient_city, recipient_district, recipient_address, ship_slot,
    sender_name, sender_phone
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
    v_slot,
    -- 寄件人必填由網頁檢查；這裡不擋，避免還開著舊頁面的客人送不出訂單
    case when has_recipient and not is_delivery then left(coalesce(trim(payload ->> 'sender_name'), ''), 40) else '' end,
    case when has_recipient and not is_delivery then left(public.clean_phone(coalesce(payload ->> 'sender_phone', '')), 20) else '' end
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
