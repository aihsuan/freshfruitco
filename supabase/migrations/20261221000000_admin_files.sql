-- 後台私用檔案（不公開）：目前放蝦皮批次上架範本，上傳一次之後每次匯出直接沿用
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'admin-files', 'admin-files', false, 5242880,
  array['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
)
on conflict (id) do nothing;

drop policy if exists "admin-files: admin read" on storage.objects;
drop policy if exists "admin-files: admin upload" on storage.objects;
drop policy if exists "admin-files: admin update" on storage.objects;
drop policy if exists "admin-files: admin delete" on storage.objects;

create policy "admin-files: admin read" on storage.objects
  for select to authenticated using (bucket_id = 'admin-files' and (select public.is_admin()));
create policy "admin-files: admin upload" on storage.objects
  for insert to authenticated with check (bucket_id = 'admin-files' and (select public.is_admin()));
create policy "admin-files: admin update" on storage.objects
  for update to authenticated using (bucket_id = 'admin-files' and (select public.is_admin()))
  with check (bucket_id = 'admin-files' and (select public.is_admin()));
create policy "admin-files: admin delete" on storage.objects
  for delete to authenticated using (bucket_id = 'admin-files' and (select public.is_admin()));
