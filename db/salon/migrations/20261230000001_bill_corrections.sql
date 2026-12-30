-- A request is a proposal, never a change to the invoice or its payment.
create table salon.bill_corrections (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references salon.invoices,
  requested_by uuid not null references salon.employees,
  requested_at timestamptz not null default now(),
  category text not null check (category in ('duplicate','item','quantity','price','customer','payment','missing','other')),
  reason text not null check (length(reason) between 1 and 300 and reason ~ '[^[:space:]]'),
  credit_count int not null check (credit_count >= 0),
  lines jsonb not null,
  amount_cents salon.lkr_cents not null check (amount_cents >= 0),
  state text not null default 'pending' check (state in ('pending','approved','rejected')),
  reviewed_by uuid references salon.employees,
  reviewed_at timestamptz,
  decision_note text check (length(decision_note) between 1 and 300 and decision_note ~ '[^[:space:]]'),
  credit_id uuid unique references salon.credits,
  check (num_nonnulls(reviewed_by,reviewed_at,decision_note) = case when state='pending' then 0 else 3 end),
  check ((credit_id is not null) = (state='approved' and amount_cents>0))
);
create unique index one_pending_correction on salon.bill_corrections(invoice_id) where state='pending';
create index correction_history on salon.bill_corrections(invoice_id,requested_at);
create index correction_requester on salon.bill_corrections(requested_by);
create index correction_reviewer on salon.bill_corrections(reviewed_by);
alter table salon.bill_corrections enable row level security;
revoke all on salon.bill_corrections from public,bos_runtime;

-- Keep the same visibility as the original receipt, including cashier-only history.
alter function salon.receipt(uuid) rename to original_receipt;
create function salon.receipt(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select salon.original_receipt(target) || jsonb_build_object('corrections',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',c.id,'state',c.state,'category',c.category,'reason',c.reason,
      'requested_by',a.name,'requested_at',c.requested_at,'reviewed_by',r.name,
      'reviewed_at',c.reviewed_at,'decision_note',c.decision_note,'credit_id',c.credit_id,
      'lines',c.lines,'amount_cents',c.amount_cents,'credit_count',c.credit_count
    ) order by c.requested_at desc,c.id)
    from salon.bill_corrections c join salon.employees a on a.id=c.requested_by
      left join salon.employees r on r.id=c.reviewed_by
    where c.invoice_id=target
  ),'[]'::jsonb))
$$;

create function salon.request_bill_correction(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'request_bill_correction',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  kind text:=payload->>'category';
  selected jsonb:=payload->'lines';
  n int;
  units jsonb:='[]';
  total bigint:=0;
  result_id uuid;
begin
  if prior is not null then return prior; end if;
  perform from salon.invoices where id=target and cashier_id=who
    and (posted_at at time zone 'Asia/Colombo')::date=salon.business_day() for update;
  if not found then raise insufficient_privilege; end if;
  if not exists(select from salon.payments where invoice_id=target) then
    raise exception 'Wait for payment verification before requesting a correction.';
  end if;
  if exists(select from salon.bill_corrections where invoice_id=target and state='pending') then
    raise exception 'This bill already has a pending correction. Refresh the bill.';
  end if;
  select count(*) into n from salon.credits where invoice_id=target;
  if n is distinct from (payload->>'credit_count')::int then
    raise exception 'Credits changed. Refresh this bill.';
  end if;
  if jsonb_typeof(selected) is distinct from 'array' or jsonb_array_length(selected)>200
    or jsonb_typeof(payload->'reason') is distinct from 'string' then raise invalid_parameter_value; end if;
  if jsonb_array_length(selected)>0 then
    -- Snapshot only valid units on this bill, using frozen prices and no client stock instructions.
    select jsonb_agg(jsonb_build_object('line_id',l.id,'quantity',x.quantity) order by l.position),
      sum(l.unit_cents*x.quantity) into units,total
    from jsonb_to_recordset(selected) x(line_id uuid,quantity int)
    join salon.invoice_lines l on l.id=x.line_id and l.invoice_id=target
    where x.quantity>0 and x.quantity<=l.quantity-coalesce(
      (select sum(quantity) from salon.credit_lines where line_id=l.id),0)
    having count(distinct l.id)=jsonb_array_length(selected);
    if total is null or total<=0 then raise exception 'Check the items and remaining quantities.'; end if;
  end if;
  if total is distinct from (payload->>'amount_cents')::bigint then
    raise exception 'Check the proposed credit amount.';
  end if;
  insert into salon.bill_corrections(invoice_id,requested_by,category,reason,credit_count,lines,amount_cents)
    values(target,who,kind,trim(payload->>'reason'),n,units,total) returning id into result_id;
  return salon.finish_write(who,request_key,'request_bill_correction',payload,result_id);
end $$;

create function salon.decide_bill_correction(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'decide_bill_correction',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  decision text:=payload->>'action';
  proposal salon.bill_corrections%rowtype;
  selected jsonb;
  credit uuid;
begin
  if prior is not null then return prior; end if;
  if decision is null or decision not in ('approve','reject')
    or jsonb_typeof(payload->'note') is distinct from 'string' then raise invalid_parameter_value; end if;
  perform from salon.invoices where id=target for update;
  select * into proposal from salon.bill_corrections
    where id=(payload->>'correction_id')::uuid and invoice_id=target and state='pending' for update;
  if not found then raise exception 'Correction no longer pending. Refresh the bill.'; end if;
  if decision='approve' and proposal.amount_cents>0 then
    select jsonb_agg(l || jsonb_build_object('returned',
      coalesce((payload->'returns'->>(l->>'line_id'))::int,0))) into selected
      from jsonb_array_elements(proposal.lines) l;
    -- This rechecks previous credits, quantities and product returns under the invoice lock.
    -- No payout source is passed. Actual payouts use the existing separate settlement action.
    credit:=salon.refund_sale(gen_random_uuid(),jsonb_build_object(
      'invoice_id',target,'credit_count',proposal.credit_count,'lines',selected,
      'amount_cents',proposal.amount_cents,'reason',proposal.reason));
  end if;
  update salon.bill_corrections set state=case decision when 'approve' then 'approved' else 'rejected' end,
    reviewed_by=who,reviewed_at=now(),decision_note=trim(payload->>'note'),credit_id=credit
    where id=proposal.id;
  return salon.finish_write(who,request_key,'decide_bill_correction',payload,proposal.id);
end $$;

create function public.request_bill_correction(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.request_bill_correction($1,$2)
$$;
create function public.decide_bill_correction(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.decide_bill_correction($1,$2)
$$;
revoke all on function public.request_bill_correction(uuid,jsonb),salon.request_bill_correction(uuid,jsonb),
  public.decide_bill_correction(uuid,jsonb),salon.decide_bill_correction(uuid,jsonb) from public;
grant execute on function public.request_bill_correction(uuid,jsonb),salon.request_bill_correction(uuid,jsonb),
  public.decide_bill_correction(uuid,jsonb),salon.decide_bill_correction(uuid,jsonb) to bos_runtime;
