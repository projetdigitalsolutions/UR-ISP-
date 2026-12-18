create or replace function private.update_ticket_work_status(p_ticket_id uuid,p_status text)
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
  select coalesce(p.display_name,u.email,'Field Technician') into v_display_name
    from auth.users u left join public.profiles p on p.id=u.id where u.id=auth.uid();
  if v_ticket.assigned_to_user_id is not null and v_ticket.assigned_to_user_id<>auth.uid() then raise exception 'This job is assigned to another technician'; end if;
  if v_ticket.assigned_to_user_id is null and coalesce(v_ticket.assigned_to,'')<>''
     and v_ticket.assigned_to not in (auth.uid()::text,coalesce(v_display_name,'')) then
    raise exception 'This job is assigned to another technician';
  end if;
  if p_status='ACKNOWLEDGED' and v_ticket.status not in ('OPEN','ASSIGNED','REWORK') then raise exception 'Ticket cannot be acknowledged from its current status'; end if;
  if p_status='IN_PROGRESS' and v_ticket.status not in ('ACKNOWLEDGED','ASSIGNED') then raise exception 'Acknowledge the job before starting work'; end if;
  update public.tickets set status=p_status,assigned_to_user_id=auth.uid(),
    assigned_to=coalesce(nullif(v_display_name,''),assigned_to),updated_at=now() where id=p_ticket_id;
end;
$function$;
