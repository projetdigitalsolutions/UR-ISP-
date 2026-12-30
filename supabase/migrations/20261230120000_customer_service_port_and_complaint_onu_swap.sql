alter table public.customers add column if not exists service_port text;

do $$
declare
  v_def text;
  v_old text := 'if upper(coalesce(v_ticket.issue_type,''''))=''COMPLAIN'' and coalesce(v_ticket.complaint_reason,'''')=''ONU Error'' then';
  v_new text := 'if upper(coalesce(v_ticket.issue_type,''''))=''COMPLAIN'' and coalesce(trim(v_report.ont_sn_mac),'''')<>'''' then';
begin
  v_def := pg_get_functiondef('private.verify_completion_report(uuid,text)'::regprocedure);
  if position(v_new in v_def)>0 then return; end if;
  if position(v_old in v_def)=0 then raise exception 'Expected COMPLAIN ONU Error condition not found'; end if;
  execute replace(v_def,v_old,v_new);
end $$;
