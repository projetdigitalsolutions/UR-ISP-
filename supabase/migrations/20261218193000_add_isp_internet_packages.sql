-- ISP-specific customer Internet Packages (separate from UR-ISP platform subscriptions)
create table if not exists public.internet_packages (
  id uuid primary key default gen_random_uuid(),
  isp_id text not null,
  package_name text not null,
  speed_mbps integer not null check (speed_mbps > 0),
  monthly_price numeric(12,2) not null default 0 check (monthly_price >= 0),
  installation_fee numeric(12,2) not null default 0 check (installation_fee >= 0),
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (isp_id, package_name)
);
alter table public.internet_packages enable row level security;
grant select, insert, update, delete on public.internet_packages to authenticated;
drop policy if exists internet_packages_select_tenant on public.internet_packages;
create policy internet_packages_select_tenant on public.internet_packages for select to authenticated
using ((select private.is_platform_owner()) or (select private.has_isp_role(internet_packages.isp_id, array['admin','intake','field']::text[])));
drop policy if exists internet_packages_insert_admin on public.internet_packages;
create policy internet_packages_insert_admin on public.internet_packages for insert to authenticated
with check ((select private.is_platform_owner()) or (select private.has_isp_role(internet_packages.isp_id, array['admin']::text[])));
drop policy if exists internet_packages_update_admin on public.internet_packages;
create policy internet_packages_update_admin on public.internet_packages for update to authenticated
using ((select private.is_platform_owner()) or (select private.has_isp_role(internet_packages.isp_id, array['admin']::text[])))
with check ((select private.is_platform_owner()) or (select private.has_isp_role(internet_packages.isp_id, array['admin']::text[])));
drop policy if exists internet_packages_delete_admin on public.internet_packages;
create policy internet_packages_delete_admin on public.internet_packages for delete to authenticated
using ((select private.is_platform_owner()) or (select private.has_isp_role(internet_packages.isp_id, array['admin']::text[])));
alter table public.tickets add column if not exists internet_package_id uuid references public.internet_packages(id) on delete set null;
alter table public.customers add column if not exists internet_package_id uuid references public.internet_packages(id) on delete set null;
create index if not exists internet_packages_isp_active_idx on public.internet_packages(isp_id, is_active);
create index if not exists tickets_internet_package_id_idx on public.tickets(internet_package_id);
create index if not exists customers_internet_package_id_idx on public.customers(internet_package_id);