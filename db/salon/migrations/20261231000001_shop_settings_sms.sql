-- A salon has its own database. Existing installations start with both features off.
create table salon.shop_settings (
  singleton boolean primary key default true check(singleton),
  staff_deposits boolean not null default false,
  revision int not null default 1
);
insert into salon.shop_settings default values;
alter table salon.shop_settings enable row level security;

create function salon.shop_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform salon.require_admin();
  return (select to_jsonb(p)-'singleton' from salon.shop_settings p);
end $$;
create function salon.save_shop_settings(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'shop.settings',payload);
begin
  if prior is not null then return prior; end if;
  if jsonb_typeof(payload->'staff_deposits') is distinct from 'boolean'
     or payload - array['staff_deposits','revision'] <> '{}' then raise invalid_parameter_value; end if;
  update salon.shop_settings set staff_deposits=(payload->>'staff_deposits')::boolean, revision=revision+1
    where revision=(payload->>'revision')::int;
  if not found then raise exception 'Settings changed. Refresh and try again.'; end if;
  return salon.finish_write(who,request_key,'shop.settings',payload,gen_random_uuid());
end $$;
create function public.shop_settings() returns jsonb language sql stable security invoker set search_path='' as $$
  select salon.shop_settings()
$$;
create function public.save_shop_settings(request_key uuid,payload jsonb) returns uuid language sql security invoker set search_path='' as $$
  select salon.save_shop_settings($1,$2)
$$;
grant execute on function public.shop_settings(),salon.shop_settings(),public.save_shop_settings(uuid,jsonb),salon.save_shop_settings(uuid,jsonb) to bos_runtime;

create or replace function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),
    'previous_close_cents',(select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'closed_today',exists(select from salon.drawer_sessions where business_date=salon.business_day() and closed_at is not null),
    'session',(select salon.drawer_summary(id) || jsonb_build_object('staff_deposits',
      (select staff_deposits from salon.shop_settings)) from salon.drawer_sessions where closed_at is null));
end $$;

create or replace function salon.dispatch_deposit(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'dispatch_deposit',payload);
  drawer uuid:=(payload->>'session_id')::uuid;
  amount bigint:=(payload->>'amount_cents')::bigint;
  reference text:=trim(payload->>'slip');
  target uuid;
begin
  if prior is not null then return prior; end if;
  if salon.actor(true) is null then
    perform from salon.shop_settings where staff_deposits for share;
    if not found then raise insufficient_privilege; end if;
  end if;
  perform salon.lock_drawer(drawer);
  if amount is null or amount<=0 or amount>salon.expected_cash(drawer) or coalesce(reference,'') !~ '[^[:space:]]'
    or length(reference)>100 then raise exception 'Check the slip and available drawer cash.'; end if;
  begin
    insert into salon.deposits(session_id,amount_cents,slip,dispatched_by)
      values(drawer,amount,reference,who) returning id into target;
  exception when unique_violation then raise exception 'Deposit slip already recorded.'; end;
  insert into salon.money_moves(account,session_id,amount_cents,actor,deposit_id) values
    ('drawer',drawer,-amount,who,target),('transit',null,amount,who,target);
  return salon.finish_write(who,request_key,'dispatch_deposit',payload,target);
end $$;

-- API-private sender application. The encrypted form is never part of a shop's public config.
create table identity.sms_settings (
  singleton boolean primary key default true check(singleton),
  revision int not null default 1,
  status text not null default 'off' check(status in ('off','pending','changes','approved')),
  application text, submitted_at timestamptz, feedback text, sender text,
  enabled boolean not null default false,
  config jsonb not null default '{}',
  birthday_run date,
  check(not enabled or (status='approved' and sender is not null))
);
insert into identity.sms_settings default values;
create table identity.sms_queue (
  id uuid primary key default gen_random_uuid(),
  kind text not null check(kind in ('bill','marketing','birthday')),
  source text not null,
  customer_id uuid not null references salon.customers,
  mobile text not null,
  template text not null,
  bill_number bigint,
  total_cents bigint,
  state text not null default 'queued' check(state in ('queued','sending','accepted','preview','cancelled','failed','unknown')),
  created_at timestamptz not null default now(), attempted_at timestamptz,
  unique(kind,source,mobile)
);
create unique index sms_bill_once on identity.sms_queue(source) where kind='bill';
create index sms_waiting on identity.sms_queue(created_at) where state='queued';
create index sms_history on identity.sms_queue(created_at desc);
grant select,update on identity.sms_settings to bos_runtime;
grant select,insert,update on identity.sms_queue to bos_runtime;

-- A shared number is ambiguous. Do not send a private receipt or personalised promotion to it.
create view salon.sms_contacts as
 select c.id,c.name,c.mobile,c.marketing,c.birthday from salon.customers c
 where not exists (select 1 from salon.customers other where other.mobile=c.mobile and other.id<>c.id);

create function salon.sms_audience(category text,bill bigint)
returns table(customer_id uuid, mobile text, name text, invoice uuid, number bigint, total_cents bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  perform salon.require_admin();
  if category='bill' then
    return query select c.id,c.mobile,c.name,i.id,i.number,i.total_cents::bigint
      from salon.invoices i join salon.payments p on p.invoice_id=i.id
      join salon.sms_contacts c on c.id=i.customer_id where i.number=bill;
  elsif category='marketing' then
    return query select c.id,c.mobile,c.name,null::uuid,null::bigint,null::bigint
      from salon.sms_contacts c where c.marketing order by c.id;
  else raise invalid_parameter_value; end if;
end $$;
grant execute on function salon.sms_audience(text,bigint) to bos_runtime;

-- Cash receipts and verified bank transfers both produce a single payment.
create function salon.queue_receipt_sms() returns trigger language plpgsql security definer set search_path='' as $$
declare template text;
begin
  select config#>>'{bill,text}' into template from identity.sms_settings
    where enabled and config#>>'{bill,on}'='true' for share;
  if template is not null then
    insert into identity.sms_queue(kind,source,customer_id,mobile,template,bill_number,total_cents)
      select 'bill',i.id::text,c.id,c.mobile,template,i.number,i.total_cents
        from salon.invoices i join salon.sms_contacts c on c.id=i.customer_id
        where i.id=new.invoice_id on conflict do nothing;
  end if;
  return new;
end $$;
create trigger queue_receipt_sms after insert on salon.payments
  for each row execute function salon.queue_receipt_sms();
