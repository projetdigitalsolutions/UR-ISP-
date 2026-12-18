create or replace function public.field_material_catalog()
returns table(id uuid, item_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.item_name
  from public.inventory as i
  where exists (
    select 1
    from public.isp_members as m
    where m.user_id = (select auth.uid())
      and m.isp_id = i.isp_id
      and m.is_active = true
      and m.role = 'field'
  )
  order by i.item_name;
$$;

revoke all on function public.field_material_catalog() from public;
revoke all on function public.field_material_catalog() from anon;
grant execute on function public.field_material_catalog() to authenticated;

update public.staff_permissions as sp
set is_allowed = false
from public.isp_members as m
where sp.member_id = m.id
  and m.role = 'field'
  and m.is_active = true
  and sp.permission_key in ('inventory.view','inventory.consume');
