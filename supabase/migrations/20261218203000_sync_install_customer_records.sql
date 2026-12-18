-- Keep Install customer records synchronized for both Intake and ISP Admin.
create or replace function public.sync_install_customer(
  p_customer_id uuid,
  p_isp_id text,
  p_full_name text,
  p_phone text,
  p_address text,
  p_zone text,
  p_package_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not private.has_isp_role(p_isp_id, array['admin','intake']::text[]) then
    raise exception 'Not authorized to update this ISP customer';
  end if;
  if p_package_id is null or not exists (
    select 1 from public.internet_packages ip
    where ip.id = p_package_id and ip.isp_id = p_isp_id
  ) then
    raise exception 'Selected Internet Package is invalid for this ISP';
  end if;
  update public.customers c
  set full_name = coalesce(nullif(trim(p_full_name), ''), c.full_name),
      phone = nullif(trim(coalesce(p_phone, '')), ''),
      address = nullif(trim(coalesce(p_address, '')), ''),
      zone = nullif(trim(coalesce(p_zone, '')), ''),
      plan_name = (select ip.package_name || ' (' || ip.speed_mbps::text || ' Mbps)'
                   from public.internet_packages ip where ip.id = p_package_id),
      internet_package_id = p_package_id,
      updated_at = now()
  where c.id = p_customer_id and c.isp_id = p_isp_id;
  if not found then
    raise exception 'Customer not found for this ISP';
  end if;
end;
$$;

revoke all on function public.sync_install_customer(uuid,text,text,text,text,text,uuid) from public;
revoke all on function public.sync_install_customer(uuid,text,text,text,text,text,uuid) from anon;
grant execute on function public.sync_install_customer(uuid,text,text,text,text,text,uuid) to authenticated;

drop policy if exists customers_insert_tenant on public.customers;
create policy customers_insert_tenant on public.customers
for insert to authenticated
with check (
  (select private.is_platform_owner())
  or (select private.has_isp_role(customers.isp_id, array['admin','intake']::text[]))
  or (select private.has_permission(customers.isp_id, 'customers.create'))
);


-- Support tenant-scoped recent-record queries and ticket/customer joins.
create index if not exists customers_isp_created_idx on public.customers (isp_id, created_at desc);
create index if not exists tickets_isp_created_idx on public.tickets (isp_id, created_at desc);
create index if not exists tickets_customer_id_idx on public.tickets (customer_id);
