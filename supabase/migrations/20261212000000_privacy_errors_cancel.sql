-- 1) 社區資料不再公開讀取：前台只能透過 get_storefront（指定網址代號）取得；分享預覽改用 get_share_meta
-- 2) 錯誤紀錄：前台發生錯誤時記下來，後台「團購設定」可以看
-- 3) 取消的訂單保留紀錄：區分「後台取消」與「LINE Pay 沒付款自動取消」，後台只顯示前者

-- ---------- 1. 社區資料 ----------
drop policy if exists "communities: public read active" on public.communities;
drop policy if exists "communities: admin read" on public.communities;
create policy "communities: admin read" on public.communities
  for select to authenticated using ((select public.is_admin()));
revoke select on public.communities from anon;

-- 分享預覽（LINE、Facebook 縮圖）只需要這四個欄位
create or replace function public.get_share_meta(p_slug text)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object('name', name, 'tagline', tagline, 'share_image_url', share_image_url, 'logo_url', logo_url)
  from public.communities where slug = p_slug and is_active limit 1;
$$;
revoke all on function public.get_share_meta(text) from public;
grant execute on function public.get_share_meta(text) to anon, authenticated;

-- ---------- 2. 錯誤紀錄 ----------
create table if not exists public.client_errors (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  count integer not null default 1,
  kind text not null default 'error' check (kind in ('error', 'order')),
  message text not null,
  page text not null default '',
  community_slug text not null default '',
  user_agent text not null default ''
);
alter table public.client_errors enable row level security;
drop policy if exists "client_errors: admin read" on public.client_errors;
drop policy if exists "client_errors: admin delete" on public.client_errors;
create policy "client_errors: admin read" on public.client_errors
  for select to authenticated using ((select public.is_admin()));
create policy "client_errors: admin delete" on public.client_errors
  for delete to authenticated using ((select public.is_admin()));
grant select, delete on public.client_errors to authenticated;

-- 前台寫入：同樣的錯誤 10 分鐘內只累加次數；每分鐘最多 30 筆；只保留最新 1000 筆
create or replace function public.log_client_error(p jsonb)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  msg text := left(trim(coalesce(p ->> 'message', '')), 500);
  k text := case when p ->> 'kind' = 'order' then 'order' else 'error' end;
  pg text := left(coalesce(p ->> 'page', ''), 200);
begin
  if msg = '' then
    return;
  end if;
  update public.client_errors
    set count = count + 1, last_at = now()
    where message = msg and kind = k and page = pg and last_at > now() - interval '10 minutes';
  if found then
    return;
  end if;
  if (select count(*) from public.client_errors where created_at > now() - interval '1 minute') >= 30 then
    return;
  end if;
  insert into public.client_errors (kind, message, page, community_slug, user_agent)
  values (k, msg, pg, left(coalesce(p ->> 'community_slug', ''), 60), left(coalesce(p ->> 'user_agent', ''), 200));
  delete from public.client_errors
    where id < (select id from public.client_errors order by id desc offset 999 limit 1);
end;
$$;
revoke all on function public.log_client_error(jsonb) from public;
grant execute on function public.log_client_error(jsonb) to anon, authenticated;

-- ---------- 3. 取消的訂單 ----------
alter table public.orders add column if not exists cancel_source text check (cancel_source in ('admin', 'payment'));
alter table public.orders add column if not exists cancelled_at timestamptz;
-- 舊的已取消訂單：LINE Pay 沒付款的是自動取消，其他視為後台取消
update public.orders
  set cancel_source = case when payment_method = 'linepay' and payment_status <> 'paid' then 'payment' else 'admin' end
  where status = 'cancelled' and cancel_source is null;

-- ============ 後台取消訂單（依社區還回數量） ============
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
    update public.community_products
      set sold = greatest(0, sold - (it ->> 'qty')::integer)
      where community_id = o.community_id and product_id = (it ->> 'product_id')::uuid;
  end loop;
  update public.orders set status = 'cancelled', cancel_source = 'admin', cancelled_at = now() where id = o.id;
  return jsonb_build_object('id', o.id, 'status', 'cancelled', 'payment_method', o.payment_method,
                            'payment_status', o.payment_status, 'total', o.total);
end;
$$;
