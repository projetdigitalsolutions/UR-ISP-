drop policy if exists "report_photos_delete_own_ticket" on storage.objects;
create policy "report_photos_delete_own_ticket" on storage.objects for delete to authenticated
using (bucket_id='report-photos' and exists (
  select 1 from public.tickets t where t.isp_id=(storage.foldername(name))[1]
  and t.id=(storage.foldername(name))[2]::uuid
  and ((select private.is_platform_owner()) or (select private.has_isp_role(t.isp_id,array['admin']))
    or ((select private.has_isp_role(t.isp_id,array['field'])) and t.assigned_to_user_id=(select auth.uid())))
));