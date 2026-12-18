insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('report-photos','report-photos',false,8388608,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=8388608,allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "report_photos_upload_own_ticket" on storage.objects;
create policy "report_photos_upload_own_ticket" on storage.objects for insert to authenticated
with check (bucket_id='report-photos' and exists (
  select 1 from public.tickets t where t.isp_id=(storage.foldername(name))[1]
  and t.id=(storage.foldername(name))[2]::uuid
  and ((select private.is_platform_owner()) or (select private.has_isp_role(t.isp_id,array['admin']))
    or ((select private.has_isp_role(t.isp_id,array['field'])) and t.assigned_to_user_id=(select auth.uid())))
));

drop policy if exists "report_photos_read_own_ticket" on storage.objects;
create policy "report_photos_read_own_ticket" on storage.objects for select to authenticated
using (bucket_id='report-photos' and exists (
  select 1 from public.tickets t where t.isp_id=(storage.foldername(name))[1]
  and t.id=(storage.foldername(name))[2]::uuid
  and ((select private.is_platform_owner()) or (select private.has_isp_role(t.isp_id,array['admin']))
    or ((select private.has_isp_role(t.isp_id,array['field'])) and t.assigned_to_user_id=(select auth.uid())))
));
