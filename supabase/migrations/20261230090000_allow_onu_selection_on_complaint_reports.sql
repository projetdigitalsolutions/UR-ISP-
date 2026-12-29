-- Allow a selected Field Stock ONU Device ID on any complaint report
-- to reserve the matching ONU serial and create the normal pending usage reservation.
do $$
declare
  v_def text;
  v_old text := 'if v_type like ''%INSTALL%'' or (v_type like ''%COMPLAIN%'' and coalesce(v_ticket.complaint_reason,'''')=''ONU Error'') or (v_type like ''%RELOCATION%'' and coalesce(trim(p_report->>''ont_sn_mac''),'''')<>'''') then';
  v_new text := 'if v_type like ''%INSTALL%'' or (v_type like ''%COMPLAIN%'' and coalesce(trim(p_report->>''ont_sn_mac''),'''')<>'''') or (v_type like ''%RELOCATION%'' and coalesce(trim(p_report->>''ont_sn_mac''),'''')<>'''') then';
begin
  v_def := pg_get_functiondef('private.submit_technical_completion_report(uuid,jsonb,jsonb)'::regprocedure);
  if position(v_new in v_def)>0 then
    return;
  end if;
  if position(v_old in v_def)=0 then
    raise exception 'Expected ONU reservation condition not found';
  end if;
  execute replace(v_def,v_old,v_new);
end $$;
