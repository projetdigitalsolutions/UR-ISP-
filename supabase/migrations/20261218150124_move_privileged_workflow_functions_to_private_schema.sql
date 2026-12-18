alter function public.field_material_catalog() set schema private;
alter function public.update_ticket_work_status(uuid,text) set schema private;
alter function public.submit_technical_completion_report(uuid,jsonb,jsonb) set schema private;
alter function public.verify_completion_report(uuid,text) set schema private;

grant usage on schema private to authenticated;
revoke all on function private.field_material_catalog() from public,anon;
revoke all on function private.update_ticket_work_status(uuid,text) from public,anon;
revoke all on function private.submit_technical_completion_report(uuid,jsonb,jsonb) from public,anon;
revoke all on function private.verify_completion_report(uuid,text) from public,anon;
grant execute on function private.field_material_catalog() to authenticated;
grant execute on function private.update_ticket_work_status(uuid,text) to authenticated;
grant execute on function private.submit_technical_completion_report(uuid,jsonb,jsonb) to authenticated;
grant execute on function private.verify_completion_report(uuid,text) to authenticated;

create or replace function public.field_material_catalog()
returns table(id uuid,item_name text)
language sql stable security invoker set search_path=''
as $function$ select * from private.field_material_catalog(); $function$;
create or replace function public.update_ticket_work_status(p_ticket_id uuid,p_status text)
returns void language sql security invoker set search_path=''
as $function$ select private.update_ticket_work_status(p_ticket_id,p_status); $function$;
create or replace function public.submit_technical_completion_report(p_ticket_id uuid,p_report jsonb,p_materials jsonb default '[]'::jsonb)
returns uuid language sql security invoker set search_path=''
as $function$ select private.submit_technical_completion_report(p_ticket_id,p_report,p_materials); $function$;
create or replace function public.verify_completion_report(p_report_id uuid,p_decision text)
returns void language sql security invoker set search_path=''
as $function$ select private.verify_completion_report(p_report_id,p_decision); $function$;

revoke all on function public.field_material_catalog() from public,anon;
revoke all on function public.update_ticket_work_status(uuid,text) from public,anon;
revoke all on function public.submit_technical_completion_report(uuid,jsonb,jsonb) from public,anon;
revoke all on function public.verify_completion_report(uuid,text) from public,anon;
grant execute on function public.field_material_catalog() to authenticated;
grant execute on function public.update_ticket_work_status(uuid,text) to authenticated;
grant execute on function public.submit_technical_completion_report(uuid,jsonb,jsonb) to authenticated;
grant execute on function public.verify_completion_report(uuid,text) to authenticated;
