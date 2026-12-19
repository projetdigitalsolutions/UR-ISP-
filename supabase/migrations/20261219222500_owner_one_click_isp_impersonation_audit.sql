create table if not exists public.owner_impersonation_logs (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  isp_id text not null references public.clients(isp_id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'active' check (status in ('active','ended')),
  user_agent text
);
create index if not exists owner_impersonation_logs_owner_started_idx
  on public.owner_impersonation_logs (owner_user_id, started_at desc);
create index if not exists owner_impersonation_logs_isp_started_idx
  on public.owner_impersonation_logs (isp_id, started_at desc);
alter table public.owner_impersonation_logs enable row level security;
revoke all on public.owner_impersonation_logs from anon, authenticated;
grant all on public.owner_impersonation_logs to service_role;
