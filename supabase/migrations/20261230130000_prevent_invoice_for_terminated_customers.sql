create or replace function public.prevent_invoice_for_terminated_customer()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_status text;
begin
  if tg_op = 'INSERT' or new.customer_id is distinct from old.customer_id then
    if new.customer_id is null then
      return new;
    end if;
    select c.status into v_status
    from public.customers c
    where c.id = new.customer_id and c.isp_id = new.isp_id;

    if not found then
      raise exception 'Invoice customer was not found in this ISP.';
    end if;

    if upper(trim(coalesce(v_status, ''))) = 'TERMINATED' then
      raise exception 'Terminated Customer အတွက် Invoice အသစ် ဖန်တီး၍ မရပါ။';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_invoice_for_terminated_customer on public.finance_invoices;
create trigger trg_prevent_invoice_for_terminated_customer
before insert or update of customer_id, isp_id
on public.finance_invoices
for each row
execute function public.prevent_invoice_for_terminated_customer();
