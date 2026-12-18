drop policy if exists "tickets_select_tenant" on public.tickets;
create policy "tickets_select_tenant" on public.tickets for select to authenticated
using (
  (select private.is_platform_owner())
  or (select private.has_isp_role(isp_id,array['admin']))
  or ((select private.has_permission(isp_id,'tickets.view'))
    and (not (select private.has_isp_role(isp_id,array['field']))
      or assigned_to_user_id=(select auth.uid())
      or (assigned_to_user_id is null and (assigned_to is null or assigned_to='' or assigned_to=(select auth.uid())::text))))
);

drop policy if exists "tickets_update_tenant" on public.tickets;
create policy "tickets_update_tenant" on public.tickets for update to authenticated
using ((select private.is_platform_owner()) or (select private.has_isp_role(isp_id,array['admin'])))
with check ((select private.is_platform_owner()) or (select private.has_isp_role(isp_id,array['admin'])));

drop policy if exists "ticket_reports_select_tenant" on public.ticket_reports;
create policy "ticket_reports_select_tenant" on public.ticket_reports for select to authenticated
using ((select private.is_platform_owner()) or (select private.has_isp_role(isp_id,array['admin']))
  or ((select private.has_permission(isp_id,'tickets.view'))
    and (not (select private.has_isp_role(isp_id,array['field'])) or submitted_by=(select auth.uid()))));

drop policy if exists "ticket_reports_insert_tenant" on public.ticket_reports;
create policy "ticket_reports_insert_tenant" on public.ticket_reports for insert to authenticated
with check ((select private.is_platform_owner()) or (select private.has_isp_role(isp_id,array['admin'])));
