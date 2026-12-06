-- 分享預覽、社區簡介、訂單查詢
-- ・share_image_url：LINE / FB 分享預覽圖（建議 1200×630）
-- ・tagline：分享預覽的副標（一句介紹）
-- ・show_intro、intro、contact_phone、contact_line：前台右上角「簡介」
-- ・enable_lookup：前台右上角「訂單查詢」（訂單編號＋戶別，或訂單編號＋訂購人姓名）

alter table public.communities
  add column if not exists share_image_url text not null default '',
  add column if not exists tagline text not null default '',
  add column if not exists show_intro boolean not null default false,
  add column if not exists intro text not null default '',
  add column if not exists contact_phone text not null default '',
  add column if not exists contact_line text not null default '',
  add column if not exists enable_lookup boolean not null default false;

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
      'tagline', c.tagline, 'share_image_url', c.share_image_url,
      'show_intro', c.show_intro, 'intro', case when c.show_intro then c.intro else '' end,
      'contact_phone', case when c.show_intro then c.contact_phone else '' end,
      'contact_line', case when c.show_intro then c.contact_line else '' end,
      'enable_lookup', c.enable_lookup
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



-- ============ 前台訂單查詢 ============
-- 社區取貨：訂單編號＋戶別；宅配：訂單編號＋訂購人姓名（比對時忽略空白、大小寫）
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
