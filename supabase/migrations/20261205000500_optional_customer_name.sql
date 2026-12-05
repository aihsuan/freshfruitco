-- 訂購人姓名改為選填：這個社區不留姓名，只用戶別辨識
-- 重新定義 place_order()，其餘檢查（開放時間、出貨日期、付款方式、依現價計算金額）不變

-- 下單：檢查開放時間、出貨日期、付款方式，並用商品現價重新計算金額
-- payload: { customer_name（選填）, unit, delivery_date, payment_method, items: [{ product_id, qty }] }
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

  -- 姓名改為選填（社區可以不留姓名），戶別仍必填
  if coalesce(trim(payload ->> 'unit'), '') = '' then
    raise exception '請填寫戶別';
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
    left(coalesce(trim(payload ->> 'customer_name'), ''), 40),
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
