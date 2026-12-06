-- LINE Pay 付款成功才成立訂單
-- ・選 LINE Pay 下單時，訂單狀態先是 awaiting_payment（等待付款），只先保留商品數量，後台不會顯示
-- ・LINE Pay 確認付款成功 → 改成 pending（待確認）並標記已付款，才算正式訂單
-- ・客人取消付款、付款失敗、或 30 分鐘內沒完成 → 改成 cancelled，保留的數量還回去
-- 也一併授權 service_role（Edge Functions 使用）讀寫訂單

-- ---------- 訂單狀態與付款憑證 ----------
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders
  add constraint orders_status_check
  check (status in ('awaiting_payment', 'pending', 'confirmed', 'shipped', 'cancelled'));
alter table public.orders add column if not exists payment_token uuid;
create index if not exists orders_awaiting_idx on public.orders (created_at) where status = 'awaiting_payment';

-- ---------- 釋放未付款訂單（數量還回去、改成 cancelled） ----------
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
    update public.products
      set sold = greatest(0, sold - (it ->> 'qty')::integer)
      where id = (it ->> 'product_id')::uuid;
  end loop;
  update public.orders set status = 'cancelled' where id = o.id;
end;
$$;
revoke all on function public.release_order(text) from public, anon, authenticated;
grant execute on function public.release_order(text) to service_role;

create or replace function public.release_expired_payments()
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  v_id text;
begin
  for v_id in
    select id from public.orders
    where status = 'awaiting_payment' and created_at < now() - interval '30 minutes'
  loop
    perform public.release_order(v_id);
  end loop;
end;
$$;
revoke all on function public.release_expired_payments() from public, anon, authenticated;
grant execute on function public.release_expired_payments() to service_role;

-- 客人在 LINE Pay 按取消、或付款失敗時由網站呼叫；需要下單時拿到的憑證，別人無法取消
create or replace function public.cancel_pending_payment(p_order_id text, p_token uuid)
returns boolean
language plpgsql security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.orders
    where id = p_order_id and payment_token = p_token and status = 'awaiting_payment'
  ) then
    perform public.release_order(p_order_id);
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.cancel_pending_payment(text, uuid) from public;
grant execute on function public.cancel_pending_payment(text, uuid) to anon, authenticated;

-- ---------- Edge Functions（service_role）需要的權限 ----------
grant usage on schema public to service_role;
grant select, update on public.orders to service_role;
grant select, update on public.products to service_role;
grant select on public.site_settings to service_role;

-- ---------- 重新定義 place_order() ----------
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
  is_linepay boolean := (payload ->> 'payment_method') = 'linepay';
  token uuid := case when (payload ->> 'payment_method') = 'linepay' then gen_random_uuid() end;
begin
  -- 先釋放逾時未付款的 LINE Pay 訂單，把保留的數量還回去
  perform public.release_expired_payments();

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
    -- 鎖住這個商品，避免兩人同時下單時超賣
    select * into p from public.products where id = (item ->> 'product_id')::uuid and is_active for update;
    if not found then
      raise exception '有商品已下架，請回購物車確認';
    end if;
    if p.stock_limit is not null and p.sold + q > p.stock_limit then
      if p.stock_limit - p.sold <= 0 then
        raise exception '「%」已售完，請回購物車調整', p.name;
      end if;
      raise exception '「%」只剩 % 份，請回購物車調整數量', p.name, p.stock_limit - p.sold;
    end if;
    update public.products set sold = sold + q where id = p.id;
    lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'price', p.price, 'qty', q);
    sum_total := sum_total + p.price * q;
  end loop;

  insert into public.orders (community, customer_name, unit, delivery_date, payment_method, payment_label, items, total, payment_status, paid_at, status, payment_token)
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
    case when payload ->> 'payment_method' = 'cash' then now() end,
    -- LINE Pay：付款成功前是「等待付款」，不算正式訂單（後台看不到），只先保留數量
    case when is_linepay then 'awaiting_payment' else 'pending' end,
    token
  )
  returning id into new_id;

  return jsonb_build_object(
    'id', new_id,
    'total', sum_total,
    'payment_label', coalesce(pm ->> 'label', ''),
    'payment_status', case when payload ->> 'payment_method' = 'cash' then 'paid' else 'unpaid' end,
    'payment_token', token
  );
exception
  when invalid_text_representation then
    raise exception '有商品已下架，請回購物車確認';
end;
$$;
