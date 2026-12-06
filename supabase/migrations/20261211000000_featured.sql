-- 人氣商品：每個社區可選 1～6 樣，前台「全部」時排最前面並加星號
-- featured_rank：1～6 的順序；null＝不是人氣商品

alter table public.community_products
  add column if not exists featured_rank smallint check (featured_rank between 1 and 6);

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
