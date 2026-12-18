drop policy if exists "isp_members_intake_field_roster" on public.isp_members;
create policy "isp_members_intake_field_roster" on public.isp_members for select to authenticated
using (role='field' and is_active=true and (select private.has_isp_role(isp_id,array['intake'])));