-- Capture the Intake staff email on ticket creation and invoice creator metadata.
-- Full subscription payment also refreshes the customer's billing state for finance managers.

alter table public.tickets
  add column if not exists intake_email text;

alter table public.finance_invoices
  add column if not exists created_by_email text,
  add column if not exists created_by_role text;

create or replace function private.capture_ticket_intake_email()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_role text;
begin
  if new.intake_email is null or btrim(new.intake_email) = '' then
    select lower(role) into v_role
    from public.isp_members
    where isp_id = new.isp_id and user_id = auth.uid() and is_active = true
    limit 1;
    if v_role = 'intake' then
      new.intake_email := nullif(auth.jwt()->>'email','');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.capture_ticket_intake_email() from public, anon, authenticated;
drop trigger if exists trg_capture_ticket_intake_email on public.tickets;
create trigger trg_capture_ticket_intake_email
before insert on public.tickets
for each row execute function private.capture_ticket_intake_email();

create or replace function private.capture_finance_invoice_creator()
returns trigger
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare v_role text;
begin
  if new.created_by is null then new.created_by := auth.uid(); end if;
  if new.created_by_email is null or btrim(new.created_by_email) = '' then
    new.created_by_email := nullif(auth.jwt()->>'email','');
  end if;
  select lower(role) into v_role
  from public.isp_members
  where isp_id = new.isp_id and user_id = coalesce(new.created_by,auth.uid()) and is_active = true
  limit 1;
  new.created_by_role := coalesce(new.created_by_role,v_role);
  return new;
end;
$$;
revoke all on function private.capture_finance_invoice_creator() from public, anon, authenticated;
drop trigger if exists trg_capture_finance_invoice_creator on public.finance_invoices;
create trigger trg_capture_finance_invoice_creator
before insert on public.finance_invoices
for each row execute function private.capture_finance_invoice_creator();

create or replace function public.receive_finance_invoice_payment(
 p_invoice_id uuid,
 p_amount numeric,
 p_payment_method text,
 p_reference_no text default null,
 p_receipt_path text default null,
 p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'private', 'pg_temp'
as $function$
declare
 v public.finance_invoices%rowtype;
 v_paid numeric;
 v_method text;
begin
 if auth.uid() is null then raise exception 'Authentication required'; end if;
 select * into v from public.finance_invoices where id=p_invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if not (
   private.is_platform_owner()
   or private.has_isp_role(v.isp_id,array['admin']::text[])
   or private.has_permission(v.isp_id,'finance.manage'::text)
 ) then raise exception 'Not authorized'; end if;
 if p_amount is null or p_amount<=0 or p_amount>v.total-v.paid_amount then
   raise exception 'Invalid payment amount';
 end if;
 v_method=upper(coalesce(p_payment_method,''));
 if v_method not in ('CASH','KPAY','WAVE','BANK','OTHER') then
   raise exception 'Invalid payment method';
 end if;
 insert into public.finance_payments(isp_id,invoice_id,customer_id,amount,payment_method,reference_no,receipt_path,note,received_by)
 values(v.isp_id,v.id,v.customer_id,p_amount,v_method,nullif(p_reference_no,''),nullif(p_receipt_path,''),p_note,auth.uid());
 v_paid=v.paid_amount+p_amount;
 perform set_config('ur_isp.finance_payment_rpc','on',true);
 update public.finance_invoices set
   paid_amount=v_paid,
   credit_balance=greatest(0,total-v_paid),
   status=case when v_paid>=total then 'PAID' else 'PARTIAL' end,
   locked_at=coalesce(locked_at,now()),
   updated_at=now()
 where id=v.id;
 perform set_config('ur_isp.finance_payment_rpc','off',true);
 insert into public.finance_ledger(isp_id,tx_type,category,amount,tx_date,description,payment_method,customer_id,invoice_id,reference_no)
 values(v.isp_id,'INCOME','Customer Invoice',p_amount,current_date,v.invoice_no||' '||v.customer_name,v_method,v.customer_id,v.id,nullif(p_reference_no,''));
 if v_paid>=v.total and v.next_due_date is not null
    and (
      private.is_platform_owner()
      or private.has_isp_role(v.isp_id,array['admin']::text[])
      or private.has_permission(v.isp_id,'customers.update'::text)
      or private.has_permission(v.isp_id,'finance.manage'::text)
    ) then
   update public.customers set paid_until=v.next_due_date,bill_status='PAID',amount_due=0,updated_at=now()
   where id=v.customer_id and isp_id=v.isp_id
     and coalesce(status,'') not in ('TERMINATED')
     and coalesce(customer_type,'') not in ('TERMINATED','FREE_USER');
 end if;
 return jsonb_build_object('paid_amount',v_paid,'balance',greatest(0,v.total-v_paid),'status',case when v_paid>=v.total then 'PAID' else 'PARTIAL' end);
end
$function$;


-- Return only Intake email attribution for invoices in the caller's own ISP.
create or replace function public.get_isp_invoice_intake_emails(p_isp_id text)
returns table(invoice_kind text, invoice_id uuid, intake_email text)
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if not (
    private.is_platform_owner()
    or private.has_isp_role(p_isp_id,array['admin']::text[])
    or private.has_permission(p_isp_id,'finance.view'::text)
    or private.has_permission(p_isp_id,'finance.manage'::text)
  ) then
    raise exception 'Not authorized';
  end if;

  return query
  select 'SUBSCRIPTION'::text, fi.id,
    coalesce(case when lower(coalesce(m.role,''))='intake' then u.email end, t.intake_email)::text
  from public.finance_invoices fi
  left join public.isp_members m
    on m.user_id=fi.created_by and m.isp_id=fi.isp_id and m.is_active=true
  left join auth.users u on u.id=fi.created_by
  left join public.tickets t on t.id=fi.source_ticket_id and t.isp_id=fi.isp_id
  where fi.isp_id=p_isp_id

  union all

  select 'SERVICE'::text, si.id, t.intake_email::text
  from public.service_invoices si
  left join public.tickets t on t.id=si.ticket_id and t.isp_id=si.isp_id
  where si.isp_id=p_isp_id;
end;
$$;
revoke all on function public.get_isp_invoice_intake_emails(text) from public, anon;
grant execute on function public.get_isp_invoice_intake_emails(text) to authenticated;
