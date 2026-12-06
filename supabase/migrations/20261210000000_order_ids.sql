-- 訂單編號改成「社區代號前兩碼＋當天第幾筆（3 碼）＋隨機 3 碼」，例如 dr001123
-- ・社區代號 dragon → dr、chanchin → ch、lufu3 → lu（只取英數字；不足兩碼用 ff）
-- ・當天＝台灣時間；同一社區同時下單會排隊，順序不會重複；超過 999 筆時自動變 4 碼
-- ・舊訂單（FF00001…）不變
-- ・訂單查詢改成不分大小寫

alter table public.orders alter column id drop default;

create or replace function public.orders_make_id()
returns trigger
language plpgsql security definer
set search_path = public
as $$
declare
  pfx text;
  day_start timestamptz;
  seq int;
  cand text;
  tries int := 0;
begin
  if new.id is not null then
    return new;
  end if;
  select lower(substr(regexp_replace(slug, '[^a-zA-Z0-9]', '', 'g'), 1, 2)) into pfx
  from public.communities where id = new.community_id;
  if coalesce(length(pfx), 0) < 2 then
    pfx := 'ff';
  end if;
  day_start := ((now() at time zone 'Asia/Taipei')::date)::timestamp at time zone 'Asia/Taipei';
  -- 同一社區同時下單時排隊，避免拿到同一個順序
  perform pg_advisory_xact_lock(hashtext('order_id:' || coalesce(new.community_id::text, '')));
  select count(*) + 1 into seq
  from public.orders where community_id is not distinct from new.community_id and created_at >= day_start;
  loop
    cand := pfx || lpad(seq::text, greatest(3, length(seq::text)), '0') || lpad(floor(random() * 1000)::int::text, 3, '0');
    exit when not exists (select 1 from public.orders where upper(id) = upper(cand));
    tries := tries + 1;
    if tries > 30 then
      raise exception '無法產生訂單編號，請再試一次';
    end if;
  end loop;
  new.id := cand;
  return new;
end;
$$;

drop trigger if exists orders_make_id on public.orders;
create trigger orders_make_id
  before insert on public.orders
  for each row execute function public.orders_make_id();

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
