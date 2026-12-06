-- 1. 後台：取消訂單、修改訂單商品（自動調整已售數量與訂單金額）
-- 2. 前台：查詢 LINE Pay 付款中訂單的結果（從 LINE App 付款後換了瀏覽器時，用來清空原本的購物車）

-- ---------- 後台取消訂單 ----------
-- 數量還回去、狀態改為 cancelled（後台列表與統計不再計算）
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
    update public.products
      set sold = greatest(0, sold - (it ->> 'qty')::integer)
      where id = (it ->> 'product_id')::uuid;
  end loop;
  update public.orders set status = 'cancelled' where id = o.id;
  return jsonb_build_object(
    'id', o.id,
    'status', 'cancelled',
    'payment_method', o.payment_method,
    'payment_status', o.payment_status,
    'total', o.total
  );
end;
$$;
revoke all on function public.admin_cancel_order(text) from public, anon;
grant execute on function public.admin_cancel_order(text) to authenticated;

-- ---------- 後台修改訂單商品 ----------
-- p_items: [{ product_id, qty }]；qty 為 0 或不在清單內代表移除
-- 原本就有的商品沿用下單時的單價；新加入的商品用目前價格
-- 增加數量時檢查販售數量，不會超賣
create or replace function public.admin_update_order_items(p_order_id text, p_items jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  o public.orders;
  p public.products;
  it jsonb;
  old_qty jsonb := '{}'::jsonb;
  old_line jsonb := '{}'::jsonb;
  new_qty jsonb := '{}'::jsonb;
  lines jsonb := '[]'::jsonb;
  pid text;
  q integer;
  delta integer;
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

  -- 原本的數量與單價
  for it in select * from jsonb_array_elements(o.items) loop
    old_qty := old_qty || jsonb_build_object(it ->> 'product_id', coalesce((old_qty ->> (it ->> 'product_id'))::integer, 0) + (it ->> 'qty')::integer);
    old_line := old_line || jsonb_build_object(it ->> 'product_id', it);
  end loop;

  -- 新的數量（同一商品出現多次就加總）
  for it in select * from jsonb_array_elements(p_items) loop
    q := coalesce((it ->> 'qty')::integer, 0);
    if q < 0 or q > 99 then
      raise exception '商品數量不正確';
    end if;
    if q > 0 then
      new_qty := new_qty || jsonb_build_object(it ->> 'product_id', coalesce((new_qty ->> (it ->> 'product_id'))::integer, 0) + q);
    end if;
  end loop;

  if new_qty = '{}'::jsonb then
    raise exception '訂單至少要有一項商品；要整筆取消請用「取消訂單」';
  end if;

  -- 調整已售數量（新舊所有商品）
  for pid in select jsonb_object_keys(old_qty) union select jsonb_object_keys(new_qty) loop
    delta := coalesce((new_qty ->> pid)::integer, 0) - coalesce((old_qty ->> pid)::integer, 0);
    if delta = 0 then
      continue;
    end if;
    select * into p from public.products where id = pid::uuid for update;
    if not found then
      if delta > 0 then
        raise exception '有商品已被刪除，無法加入';
      end if;
      continue;
    end if;
    if delta > 0 and p.stock_limit is not null and p.sold + delta > p.stock_limit then
      raise exception '「%」只剩 % 份', p.name, greatest(p.stock_limit - p.sold, 0);
    end if;
    update public.products set sold = greatest(0, sold + delta) where id = p.id;
  end loop;

  -- 組出新的商品明細
  for pid in select jsonb_object_keys(new_qty) loop
    q := (new_qty ->> pid)::integer;
    if old_line ? pid then
      lines := lines || jsonb_build_object(
        'product_id', pid,
        'name', old_line -> pid ->> 'name',
        'price', (old_line -> pid ->> 'price')::integer,
        'qty', q
      );
      new_total := new_total + (old_line -> pid ->> 'price')::integer * q;
    else
      select * into p from public.products where id = pid::uuid;
      lines := lines || jsonb_build_object('product_id', p.id, 'name', p.name, 'price', p.price, 'qty', q);
      new_total := new_total + p.price * q;
    end if;
  end loop;

  update public.orders set items = lines, total = new_total where id = o.id;
  return jsonb_build_object('id', o.id, 'items', lines, 'total', new_total, 'old_total', o.total);
exception
  when invalid_text_representation then
    raise exception '商品資料不正確';
end;
$$;
revoke all on function public.admin_update_order_items(text, jsonb) from public, anon;
grant execute on function public.admin_update_order_items(text, jsonb) to authenticated;

-- ---------- 前台：查詢 LINE Pay 付款中訂單的結果 ----------
-- 需要下單時拿到的憑證，只回傳狀態（placed：已成立、cancelled：未成立、awaiting：付款中）
create or replace function public.check_pending_payment(p_order_id text, p_token uuid)
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  s text;
begin
  perform public.release_expired_payments();
  select status into s from public.orders where id = p_order_id and payment_token = p_token;
  if s is null then
    return 'cancelled';
  elsif s = 'awaiting_payment' then
    return 'awaiting';
  elsif s = 'cancelled' then
    return 'cancelled';
  end if;
  return 'placed';
end;
$$;
revoke all on function public.check_pending_payment(text, uuid) from public;
grant execute on function public.check_pending_payment(text, uuid) to anon, authenticated;
