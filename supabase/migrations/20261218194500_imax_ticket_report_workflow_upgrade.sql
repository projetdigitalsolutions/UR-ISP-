alter table public.tickets
  add column if not exists priority text not null default 'Normal',
  add column if not exists old_zone text,
  add column if not exists old_address text;

alter table public.ticket_reports
  add column if not exists ont_sn_mac text,
  add column if not exists splitter_port text,
  add column if not exists rx_power_dbm numeric(6,2),
  add column if not exists drop_cable_m numeric(10,2),
  add column if not exists fast_conn_qty integer not null default 0,
  add column if not exists root_cause text,
  add column if not exists photo_url text,
  add column if not exists remarks text,
  add column if not exists install_user_id text,
  add column if not exists wan_access text,
  add column if not exists admin_verify text not null default 'Pending',
  add column if not exists verified_by uuid references auth.users(id),
  add column if not exists verified_at timestamptz;

create index if not exists tickets_isp_status_created_idx on public.tickets (isp_id,status,created_at desc);
create index if not exists ticket_reports_ticket_created_idx on public.ticket_reports (ticket_id,created_at desc);

create or replace function public.update_ticket_work_status(p_ticket_id uuid,p_status text)
returns void language plpgsql security definer set search_path=''
as $function$
declare v_ticket public.tickets%rowtype; v_member public.isp_members%rowtype; v_display_name text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_status not in ('ACKNOWLEDGED','IN_PROGRESS') then raise exception 'Invalid field status'; end if;
  select * into v_ticket from public.tickets t where t.id=p_ticket_id for update;
  if not found then raise exception 'Ticket not found'; end if;
  select * into v_member from public.isp_members m where m.user_id=auth.uid() and m.isp_id=v_ticket.isp_id and m.is_active=true and m.role='field' limit 1;
  if not found then raise exception 'Active Field membership required'; end if;
  if v_ticket.assigned_to_user_id is not null and v_ticket.assigned_to_user_id<>auth.uid() then raise exception 'This job is assigned to another technician'; end if;
  if p_status='ACKNOWLEDGED' and v_ticket.status not in ('OPEN','ASSIGNED','REWORK') then raise exception 'Ticket cannot be acknowledged from its current status'; end if;
  if p_status='IN_PROGRESS' and v_ticket.status not in ('ACKNOWLEDGED','ASSIGNED') then raise exception 'Acknowledge the job before starting work'; end if;
  select coalesce(p.display_name,u.email,'Field Technician') into v_display_name from auth.users u left join public.profiles p on p.id=u.id where u.id=auth.uid();
  update public.tickets set status=p_status,assigned_to_user_id=auth.uid(),assigned_to=coalesce(nullif(v_display_name,''),assigned_to),updated_at=now() where id=p_ticket_id;
end;
$function$;

create or replace function public.submit_technical_completion_report(p_ticket_id uuid,p_report jsonb,p_materials jsonb default '[]'::jsonb)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare v_ticket public.tickets%rowtype; v_member public.isp_members%rowtype; v_report_id uuid; v_item record; v_updated integer; v_latest_status text; v_type text; v_rx numeric; v_cable numeric; v_fast integer; v_is_owner boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_report is null or jsonb_typeof(p_report)<>'object' then raise exception 'Report details are required'; end if;
  if jsonb_typeof(coalesce(p_materials,'[]'::jsonb))<>'array' then raise exception 'Materials must be an array'; end if;
  select * into v_ticket from public.tickets t where t.id=p_ticket_id for update;
  if not found then raise exception 'Ticket not found'; end if;
  v_is_owner := (select private.is_platform_owner());
  select * into v_member from public.isp_members m where m.user_id=auth.uid() and m.isp_id=v_ticket.isp_id and m.is_active=true limit 1;
  if not v_is_owner and (not found or v_member.role not in ('field','admin')) then raise exception 'Field or Admin membership required'; end if;
  if not v_is_owner and v_member.role='field' and v_ticket.assigned_to_user_id is distinct from auth.uid() then raise exception 'This job must be acknowledged and assigned to you before reporting'; end if;
  if v_ticket.status<>'IN_PROGRESS' then raise exception 'Set the ticket to IN_PROGRESS before submitting a report'; end if;
  select tr.admin_verify into v_latest_status from public.ticket_reports tr where tr.ticket_id=p_ticket_id order by tr.created_at desc limit 1;
  if found and coalesce(v_latest_status,'Pending') not in ('Rework','Rejected') then raise exception 'A report already exists for this ticket and is awaiting review or has been approved'; end if;
  v_type:=upper(coalesce(v_ticket.issue_type,''));
  v_rx:=nullif(p_report->>'rx_power_dbm','')::numeric;
  v_cable:=coalesce(nullif(p_report->>'drop_cable_m','')::numeric,0);
  v_fast:=coalesce(nullif(p_report->>'fast_conn_qty','')::integer,0);
  if v_rx is null or v_rx < -27 or v_rx > -8 then raise exception 'Optical Power must be between -27 and -8 dBm'; end if;
  if v_cable<0 or v_fast<0 then raise exception 'Cable and connector quantities must not be negative'; end if;
  if v_type like '%INSTALL%' or v_type like '%RELOCATION%' then
    if coalesce(trim(p_report->>'ont_sn_mac'),'')='' then raise exception 'ONT MAC / Serial is required'; end if;
    if coalesce(trim(p_report->>'install_user_id'),'')='' then raise exception 'Install User ID is required'; end if;
    if coalesce(p_report->>'wan_access','') not in ('On','Off') then raise exception 'WAN Access must be On or Off'; end if;
    if nullif(p_report->>'drop_cable_m','') is null then raise exception 'Drop Cable length is required'; end if;
  elsif coalesce(trim(p_report->>'root_cause'),'')='' then raise exception 'Root cause is required for complaint reports'; end if;
  for v_item in select (x->>'inventory_id')::uuid as inventory_id,(x->>'qty')::integer as qty from jsonb_array_elements(coalesce(p_materials,'[]'::jsonb)) x loop
    if v_item.qty is null or v_item.qty<=0 then raise exception 'Invalid material quantity'; end if;
    update public.inventory i set stock_qty=i.stock_qty-v_item.qty,updated_at=now() where i.id=v_item.inventory_id and i.isp_id=v_ticket.isp_id and i.stock_qty>=v_item.qty;
    get diagnostics v_updated=row_count;
    if v_updated<>1 then raise exception 'Insufficient stock or inventory item not found'; end if;
    insert into public.inventory_movements(isp_id,inventory_id,ticket_id,movement_type,quantity,note,created_by) values(v_ticket.isp_id,v_item.inventory_id,p_ticket_id,'OUT',v_item.qty,'Used for field completion report',auth.uid());
  end loop;
  insert into public.ticket_reports(isp_id,ticket_id,submitted_by,report_text,ticket_status,materials,ont_sn_mac,splitter_port,rx_power_dbm,drop_cable_m,fast_conn_qty,root_cause,photo_url,remarks,install_user_id,wan_access,admin_verify)
  values(v_ticket.isp_id,p_ticket_id,auth.uid(),coalesce(nullif(p_report->>'report_text',''),nullif(p_report->>'remarks',''),'Field completion report'),'COMPLETED',coalesce(p_materials,'[]'::jsonb),nullif(p_report->>'ont_sn_mac',''),nullif(p_report->>'splitter_port',''),v_rx,v_cable,v_fast,nullif(p_report->>'root_cause',''),nullif(p_report->>'photo_url',''),nullif(p_report->>'remarks',''),nullif(p_report->>'install_user_id',''),nullif(p_report->>'wan_access',''),'Pending')
  returning id into v_report_id;
  update public.tickets set status='COMPLETED',updated_at=now() where id=p_ticket_id;
  return v_report_id;
end;
$function$;

create or replace function public.verify_completion_report(p_report_id uuid,p_decision text)
returns void language plpgsql security definer set search_path=''
as $function$
declare v_report public.ticket_reports%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_decision not in ('Approved','Rework') then raise exception 'Decision must be Approved or Rework'; end if;
  select * into v_report from public.ticket_reports r where r.id=p_report_id for update;
  if not found then raise exception 'Report not found'; end if;
  if not (select private.is_platform_owner()) and not (select private.has_isp_role(v_report.isp_id,array['admin'])) then raise exception 'ISP Admin access required'; end if;
  if v_report.admin_verify<>'Pending' then raise exception 'This report has already been reviewed'; end if;
  update public.ticket_reports set admin_verify=p_decision,verified_by=auth.uid(),verified_at=now() where id=p_report_id;
  if p_decision='Approved' then update public.tickets set status='VERIFIED',updated_at=now() where id=v_report.ticket_id;
  else update public.tickets set status=case when assigned_to_user_id is null then 'OPEN' else 'ASSIGNED' end,updated_at=now() where id=v_report.ticket_id; end if;
end;
$function$;

revoke all on function public.update_ticket_work_status(uuid,text) from public,anon;
revoke all on function public.submit_technical_completion_report(uuid,jsonb,jsonb) from public,anon;
revoke all on function public.verify_completion_report(uuid,text) from public,anon;
grant execute on function public.update_ticket_work_status(uuid,text) to authenticated;
grant execute on function public.submit_technical_completion_report(uuid,jsonb,jsonb) to authenticated;
grant execute on function public.verify_completion_report(uuid,text) to authenticated;
