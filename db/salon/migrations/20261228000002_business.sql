
-- access.sql
create function salon.session_user_id(require_mfa boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select s.user_id from identity.sessions s where s.user_id = identity.uid()
    and s.id = (identity.context()->>'session_id')::uuid
    and s.purpose is null and (s.not_after is null or s.not_after > now())
    and (not require_mfa or s.verified)
$$;
revoke all on function salon.session_user_id(boolean) from public, bos_runtime;
grant execute on function salon.session_user_id(boolean) to bos_owner;

alter default privileges revoke execute on functions from public;
create domain salon.lkr_cents as bigint check (value between -9007199254740991 and 9007199254740991);

create table salon.employees (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 100),
  job text not null check (length(job) between 1 and 80),
  shift_start time not null,
  shift_end time not null check (shift_end > shift_start),
  active boolean not null default true,
  revision integer not null default 1,
  created_at timestamptz not null default now()
);
-- No account row means scheduling only. An unbound row reserves an invitation.
create table salon.staff_accounts (
  employee_id uuid primary key references salon.employees(id),
  user_id uuid unique,
  email text unique not null check (email = lower(trim(email)) and length(email) <= 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  role text not null check (role in ('admin','staff'))
);
create table salon.audit_events (
  id bigint generated always as identity primary key,
  actor uuid not null references salon.employees(id),
  action text not null,
  record_id uuid not null,
  occurred_at timestamptz not null default now()
);
create table salon.request_keys (
  actor uuid not null references salon.employees(id),
  request_key uuid not null,
  input_hash bytea not null,
  result uuid not null references salon.employees(id),
  created_at timestamptz not null default now(),
  primary key (actor,request_key)
);
alter table salon.employees enable row level security;
alter table salon.staff_accounts enable row level security;
alter table salon.audit_events enable row level security;
alter table salon.request_keys enable row level security;
revoke all on all tables in schema salon from public, bos_runtime;

create index audit_events_actor_idx on salon.audit_events(actor);
create index request_keys_result_idx on salon.request_keys(result);

create function salon.actor(admin_only boolean) returns uuid
language sql stable security definer set search_path = '' as $$
  select e.id from salon.employees e join salon.staff_accounts a on e.id=a.employee_id
  where a.user_id=salon.session_user_id(false) and e.active
    and (a.role='staff' or a.user_id=salon.session_user_id(true))
    and (a.role='admin' or not admin_only)
$$;

create function salon.my_access() returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when salon.actor(false) is null then jsonb_build_object('role','mfa')
    else jsonb_build_object('id',e.id,'name',e.name,'job',e.job,'role',a.role,
      'start',to_char(e.shift_start,'HH24:MI'),'end',to_char(e.shift_end,'HH24:MI')) end
  from salon.staff_accounts a join salon.employees e on a.employee_id=e.id
  where a.user_id=salon.session_user_id(false) and e.active
$$;

create function salon.require_admin() returns uuid
language plpgsql stable set search_path = '' as $$
declare actor_id uuid := salon.actor(true);
begin
  if actor_id is null then raise insufficient_privilege using message='Active administrator with MFA required'; end if;
  return actor_id;
end $$;

create function salon.owner_summary() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select jsonb_build_object('active',count(*) filter(where e.active),
    'accounts',count(a.user_id) filter(where e.active),
    'pending',count(a.email) filter(where e.active and a.user_id is null))
    from salon.employees e left join salon.staff_accounts a on e.id=a.employee_id);
end $$;

create function salon.list_employees() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
    'job',e.job,'active',e.active,'revision',e.revision,
    'start',to_char(e.shift_start,'HH24:MI'),'end',to_char(e.shift_end,'HH24:MI'),
    'email',a.email,'role',coalesce(a.role,'none'),'linked',a.user_id is not null)
    order by e.active desc,e.name,e.id),'[]'::jsonb)
    from salon.employees e left join salon.staff_accounts a on e.id=a.employee_id);
end $$;

create function salon.save_employee(request_key uuid, profile jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller uuid;
  target uuid := (profile->>'id')::uuid;
  action text := case when target is null then 'employee.created' else 'employee.updated' end;
  access_role text := profile->>'role';
  address text := nullif(lower(trim(profile->>'email')),'');
  enabled boolean := (profile->>'active')::boolean;
  previous salon.staff_accounts%rowtype;
  prior salon.request_keys%rowtype;
  digest bytea := sha256(convert_to('save_employee:'||profile::text,'UTF8'));
begin
  -- Serialize rare team writes, including concurrent role changes and retries.
  perform salon.require_admin();
  lock table salon.employees in share row exclusive mode;
  caller := salon.require_admin();
  select * into prior from salon.request_keys r
    where r.actor=caller and r.request_key=save_employee.request_key;
  if found then
    if prior.input_hash is distinct from digest then
      raise exception 'Request key already used with different input' using errcode='22023';
    end if;
    return prior.result;
  end if;
  if access_role is null or access_role not in ('staff','admin','none')
    or (access_role='none') <> (address is null)
    or (profile->>'start') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or (profile->>'end') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Invalid access or shift' using errcode='22023';
  end if;
  if target is null then
    insert into salon.employees(name,job,shift_start,shift_end,active)
      values(trim(profile->>'name'),trim(profile->>'job'),(profile->>'start')::time,
        (profile->>'end')::time,enabled) returning id into target;
  else
    select * into previous from salon.staff_accounts where employee_id=target for update;
    if previous.email is not null and previous.email is distinct from address then
      raise exception 'Account email cannot be reassigned' using errcode='22023';
    end if;
    if target=caller and (not enabled or access_role<>'admin') then
      raise exception 'Cannot remove your own access' using errcode='42501';
    end if;
    update salon.employees set name=trim(profile->>'name'),job=trim(profile->>'job'),
      shift_start=(profile->>'start')::time,shift_end=(profile->>'end')::time,
      active=enabled,revision=revision+1
    where id=target and revision=(profile->>'revision')::int;
    if not found then raise exception 'Reload this profile before editing' using errcode='40001'; end if;
  end if;
  if access_role<>'none' then
    insert into salon.staff_accounts(employee_id,email,role) values(target,address,access_role)
      on conflict(employee_id) do update set role=excluded.role;
  end if;
  insert into salon.audit_events(actor,action,record_id) values(caller,action,target);
  insert into salon.request_keys(actor,request_key,input_hash,result)
    values(caller,request_key,digest,target);
  return target;
end $$;

-- Only use the reserved address, never a client-supplied role or Auth user ID.
create function salon.invite_target(employee uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
begin
  perform salon.require_admin();
  return (select a.email from salon.staff_accounts a join salon.employees e on a.employee_id=e.id
    where e.id=employee and e.active and a.user_id is null);
end $$;

create function salon.link_invitation() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  -- Auth may insert the user first, then set invited_at in the same transaction.
  -- Only email addresses reserved by the owner can enter this project.
  if tg_op='INSERT' and not exists (
    select from salon.staff_accounts a join salon.employees e on e.id=a.employee_id
    where a.email=lower(new.email) and e.active and a.user_id is null
  ) then
    raise insufficient_privilege using message='A studio invitation is required';
  end if;
  if new.invited_at is not null then
    update salon.staff_accounts set user_id=new.id
      where email=lower(new.email) and user_id is null returning employee_id into target;
    if found then
      insert into salon.audit_events(actor,action,record_id) values(target,'account.linked',target);
    end if;
  end if;
  return new;
end $$;

grant usage on schema salon to bos_runtime;
grant execute on function salon.my_access(), salon.owner_summary(), salon.list_employees(),
  salon.save_employee(uuid,jsonb), salon.invite_target(uuid) to bos_runtime;
grant execute on function salon.actor(boolean) to bos_runtime;

alter table salon.staff_accounts add foreign key(user_id) references identity.users(id) on delete restrict;
-- Keep elevated implementations outside the exposed schema. Public wrappers
-- run as the caller and preserve the API consumed by the two clients.
create function public.my_access() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.my_access() $$;
create function public.owner_summary() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.owner_summary() $$;
create function public.list_employees() returns jsonb
language sql stable security invoker set search_path = '' as $$ select salon.list_employees() $$;
create function public.save_employee(request_key uuid, profile jsonb) returns uuid
language sql security invoker set search_path = '' as $$ select salon.save_employee($1,$2) $$;
create function public.invite_target(employee uuid) returns text
language sql stable security invoker set search_path = '' as $$ select salon.invite_target($1) $$;
revoke all on function public.my_access(), public.owner_summary(), public.list_employees(),
  public.save_employee(uuid,jsonb), public.invite_target(uuid) from public;
grant execute on function public.my_access(), public.owner_summary(), public.list_employees(),
  public.save_employee(uuid,jsonb), public.invite_target(uuid) to bos_runtime;
create trigger bos_link_invitation after insert or update of invited_at on identity.users
  for each row execute function salon.link_invitation();

-- A public signup for a reserved address must not pre-empt the real invitation.
-- At commit, Auth must have marked it invited or confirmed by an administrator.
create function salon.check_registration() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select from identity.users u where u.id=new.id and u.invited_at is null
    and u.email_confirmed_at is null) then
    raise insufficient_privilege using message='A studio invitation is required';
  end if;
  return null;
end $$;
revoke all on function salon.check_registration() from public, bos_runtime;
create constraint trigger bos_check_registration after insert on identity.users
  deferrable initially deferred for each row execute function salon.check_registration();

-- Invalidate sessions on either access transition, including reactivation. Old JWTs
-- cannot regain access because session_user_id also checks the exact session ID.
create function salon.revoke_sessions() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='employees' then
    delete from identity.sessions where user_id=(select a.user_id from salon.staff_accounts a where a.employee_id=new.id);
  else
    delete from identity.sessions where user_id=new.user_id;
  end if;
  return new;
end $$;
revoke all on function salon.revoke_sessions() from public, bos_runtime;
create trigger bos_status_change after update of active on salon.employees
  for each row when (old.active is distinct from new.active) execute function salon.revoke_sessions();
create trigger bos_role_change after update of role on salon.staff_accounts
  for each row when (old.role is distinct from new.role) execute function salon.revoke_sessions();

insert into files.buckets(id,name,public) values ('receipts','receipts',false);
create policy receipt_read on files.objects for select to bos_runtime using (
  bucket_id='receipts' and ((select salon.actor(true)) is not null or
    ((select salon.actor(false)) is not null and split_part(name,'/',1)=(select identity.uid())::text))
);
create policy receipt_insert on files.objects for insert to bos_runtime with check (
  bucket_id='receipts' and (select salon.actor(false)) is not null and split_part(name,'/',1)=(select identity.uid())::text
);

-- catalog_and_drawer.sql

-- Reuse the actor/key namespace. Results now identify inventory and drawer
-- records as well as employees. The actor FK and existing results stay intact.
alter table salon.request_keys drop constraint request_keys_result_fkey;

create table salon.catalog_items (
  id uuid primary key default gen_random_uuid(),
  code text unique not null check(code ~ '^[A-Z0-9][A-Z0-9._-]{0,39}$'),
  kind text not null check(kind in ('service','product')),
  name text not null check(length(trim(name)) between 1 and 100),
  category text not null check(length(trim(category)) between 1 and 70),
  price_cents salon.lkr_cents not null check(price_cents between 0 and 99999999999),
  duration_min integer,
  low_stock integer,
  active boolean not null default false,
  quick_pick boolean not null default true,
  revision integer not null default 1,
  check(case when kind='service' then duration_min is not null and duration_min between 1 and 1440 and low_stock is null
    else duration_min is null and low_stock is not null and low_stock>=0 end)
);
create table salon.stock_moves (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references salon.catalog_items(id),
  kind text not null check(kind in ('opening','receipt','adjustment')),
  units integer not null,
  reason text check(length(trim(reason)) between 1 and 300),
  actor uuid not null references salon.employees(id),
  posted_at timestamptz not null default clock_timestamp(),
  check ((kind='opening' and units>=0) or (kind='receipt' and units>0)
    or (kind='adjustment' and units<>0 and reason is not null))
);
create unique index first_count_per_product on salon.stock_moves(item_id) where kind='opening';
create index stock_moves_item_time on salon.stock_moves(item_id,posted_at desc);
create index stock_moves_actor on salon.stock_moves(actor);

create table salon.accounts (
  code text primary key check(code in ('drawer','bank','transit')),
  name text not null
);
insert into salon.accounts(code,name) values
  ('drawer','Cash drawer'),('bank','Studio bank account'),('transit','Cash in transit');

-- Opening float is a starting balance, never a sale or cash receipt.
create table salon.drawer_sessions (
  id uuid primary key default gen_random_uuid(),
  account text not null default 'drawer' references salon.accounts(code) check(account='drawer'),
  business_date date not null default (now() at time zone 'Asia/Colombo')::date,
  opened_at timestamptz not null default now(),
  opened_by uuid not null references salon.employees(id),
  opening_cents salon.lkr_cents not null check(opening_cents>=0),
  previous_close_cents salon.lkr_cents,
  opening_note text check(length(trim(opening_note)) between 1 and 300),
  closed_at timestamptz,
  accepted_cents salon.lkr_cents check(accepted_cents>=0),
  unique(account,business_date),
  check(previous_close_cents is null or previous_close_cents=opening_cents or opening_note is not null),
  check((closed_at is null)=(accepted_cents is null))
);
create unique index one_open_drawer on salon.drawer_sessions(account) where closed_at is null;
create index drawer_session_actor on salon.drawer_sessions(opened_by);

alter table salon.catalog_items enable row level security;
alter table salon.stock_moves enable row level security;
alter table salon.accounts enable row level security;
alter table salon.drawer_sessions enable row level security;
revoke all on salon.catalog_items,salon.stock_moves,salon.accounts,salon.drawer_sessions from public, bos_runtime;

-- Only called by the private write functions. Serialize retries before locking
-- inventory or the shared drawer. A failed write also rolls back its key.
create function salon.begin_write(who uuid, k uuid, op text, payload jsonb) returns uuid
language plpgsql set search_path='' as $$
declare
  prior salon.request_keys%rowtype;
  fingerprint bytea := sha256(convert_to(op||':'||payload::text,'UTF8'));
begin
  if who is null then raise insufficient_privilege; end if;
  if k is null or payload is null then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(who::text||k::text,0));
  select * into prior from salon.request_keys where actor=who and request_key=k;
  if prior.input_hash is distinct from fingerprint and found then
    raise exception 'Request key already used with different input' using errcode='22023';
  end if;
  return prior.result;
end $$;
create function salon.finish_write(who uuid,k uuid,op text,payload jsonb,target uuid) returns uuid
language plpgsql set search_path='' as $$
begin
  insert into salon.request_keys(actor,request_key,input_hash,result)
    values(who,k,sha256(convert_to(op||':'||payload::text,'UTF8')),target);
  insert into salon.audit_events(actor,action,record_id) values(who,op,target);
  return target;
end $$;

create function salon.catalog_snapshot() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare admin_view boolean := salon.actor(true) is not null;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'items',coalesce((select jsonb_agg(to_jsonb(i)||jsonb_build_object('units',m.units) order by i.name,i.code)
      from salon.catalog_items i left join
        (select item_id,sum(units) units from salon.stock_moves group by item_id) m on i.id=m.item_id
      where admin_view or i.active),'[]'::jsonb),
    'providers',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id)
      from salon.employees where active),'[]'::jsonb));
end $$;

create function salon.save_catalog_item(request_key uuid, item jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  target uuid := (item->>'id')::uuid;
  code_in text := upper(trim(item->>'code'));
  is_active boolean := (item->>'active')::boolean;
  opening integer := (item->>'opening_units')::integer;
  operation text := case when target is null then 'catalog.created' else 'catalog.updated' end;
  replay uuid := salon.begin_write(who,request_key,operation,item);
begin
  if replay is not null then return replay; end if;
  if target is null then
    insert into salon.catalog_items(code,kind,name,category,price_cents,duration_min,low_stock,quick_pick,active)
      values(code_in,item->>'kind',trim(item->>'name'),trim(item->>'category'),(item->>'price_cents')::bigint,
        (item->>'duration_min')::int,(item->>'low_stock')::int,(item->>'quick_pick')::boolean,is_active)
      returning id into target;
  else
    update salon.catalog_items set name=trim(item->>'name'),category=trim(item->>'category'),
      price_cents=(item->>'price_cents')::bigint,duration_min=(item->>'duration_min')::int,
      low_stock=(item->>'low_stock')::int,quick_pick=(item->>'quick_pick')::boolean,
      active=is_active,revision=revision+1
      where id=target and code=code_in and kind=item->>'kind' and revision=(item->>'revision')::int;
    if not found then raise exception 'Refresh item before editing' using errcode='40001'; end if;
  end if;
  if opening is not null then
    if item->>'kind'<>'product' then raise invalid_parameter_value; end if;
    insert into salon.stock_moves(item_id,kind,units,actor) values(target,'opening',opening,who);
  end if;
  if is_active and item->>'kind'='product' and not exists(
     select from salon.stock_moves where item_id=target and kind='opening') then
    raise exception 'Count opening stock before activation' using errcode='22023';
  end if;
  return salon.finish_write(who,request_key,operation,item,target);
end $$;

-- Import metadata only. Existing prices, activation and counts never change on reimport.
create function salon.import_catalog(request_key uuid, items jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  replay uuid := salon.begin_write(who,request_key,'catalog.imported',items);
begin
  if replay is not null then return replay; end if;
  if jsonb_typeof(items)<>'array' or jsonb_array_length(items) not between 1 and 500 then
    raise invalid_parameter_value;
  end if;
  with added as (
    insert into salon.catalog_items(code,kind,name,category,price_cents,duration_min,low_stock,quick_pick)
    select upper(trim(x->>'code')),x->>'kind',trim(x->>'name'),trim(x->>'category'),
      (x->>'price_cents')::bigint,(x->>'duration_min')::int,(x->>'low_stock')::int,
      coalesce((x->>'quick_pick')::boolean,true)
    from jsonb_array_elements(items) x order by 1
    on conflict(code) do nothing returning id
  ) insert into salon.audit_events(actor,action,record_id) select who,'catalog.created',id from added;
  return salon.finish_write(who,request_key,'catalog.imported',items,gen_random_uuid());
end $$;

create function salon.record_stock(request_key uuid, movement jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  replay uuid := salon.begin_write(who,request_key,'stock.recorded',movement);
  target uuid := (movement->>'item_id')::uuid;
  amount int := (movement->>'units')::integer;
  balance bigint;
  movement_id uuid;
begin
  if replay is not null then return replay; end if;
  if movement->>'kind' not in ('receipt','adjustment') then raise invalid_parameter_value; end if;
  perform 1 from salon.catalog_items where id=target and kind='product' for update;
  if not found then raise invalid_parameter_value; end if;
  select sum(units) into balance from salon.stock_moves where item_id=target;
  if balance is null or balance+amount not between 0 and 2147483647 then
    raise exception 'Invalid stock balance' using errcode='22023';
  end if;
  insert into salon.stock_moves(item_id,kind,units,reason,actor)
    values(target,movement->>'kind',amount,nullif(trim(movement->>'reason'),''),who)
    returning id into movement_id;
  update salon.catalog_items set revision=revision+1 where id=target;
  return salon.finish_write(who,request_key,'stock.recorded',movement,movement_id);
end $$;

create function salon.stock_history(item_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform salon.require_admin();
  return coalesce((select jsonb_agg(to_jsonb(m) order by m.posted_at desc) from (
    select s.id,s.posted_at,s.kind,s.units,s.reason,e.name as employee
    from salon.stock_moves s join salon.employees e on s.actor=e.id
    where s.item_id=stock_history.item_id order by s.posted_at desc limit 30
  ) m),'[]'::jsonb);
end $$;

create function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),'previous_close_cents',
    (select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'session',(select jsonb_build_object('id',d.id,'business_date',d.business_date,
      'opened_by',e.name,'opened_at',d.opened_at,'opening_cents',d.opening_cents)
      from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by where d.closed_at is null));
end $$;

create function salon.open_drawer(request_key uuid, opening jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  replay uuid := salon.begin_write(who,request_key,'drawer.opened',opening);
  target uuid;
  previous bigint;
begin
  if replay is not null then return replay; end if;
  perform 1 from salon.accounts where code='drawer' for update;
  if exists(select from salon.drawer_sessions where closed_at is null) then
    raise exception 'Drawer already open' using errcode='55000';
  end if;
  select accepted_cents into previous from salon.drawer_sessions
    where closed_at is not null order by closed_at desc limit 1;
  insert into salon.drawer_sessions(opened_by,opening_cents,previous_close_cents,opening_note)
    values(who,(opening->>'opening_cents')::bigint,previous,nullif(trim(opening->>'note'),''))
    returning id into target;
  return salon.finish_write(who,request_key,'drawer.opened',opening,target);
end $$;

create function public.catalog_snapshot() returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.catalog_snapshot()
$$;
revoke all on function public.catalog_snapshot(), salon.catalog_snapshot() from public;
grant execute on function public.catalog_snapshot(), salon.catalog_snapshot() to bos_runtime;

create function public.save_catalog_item(request_key uuid, item jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.save_catalog_item($1,$2)
$$;
revoke all on function public.save_catalog_item(uuid,jsonb), salon.save_catalog_item(uuid,jsonb) from public;
grant execute on function public.save_catalog_item(uuid,jsonb), salon.save_catalog_item(uuid,jsonb) to bos_runtime;

create function public.import_catalog(request_key uuid, items jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.import_catalog($1,$2)
$$;
revoke all on function public.import_catalog(uuid,jsonb), salon.import_catalog(uuid,jsonb) from public;
grant execute on function public.import_catalog(uuid,jsonb), salon.import_catalog(uuid,jsonb) to bos_runtime;

create function public.record_stock(request_key uuid, movement jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.record_stock($1,$2)
$$;
revoke all on function public.record_stock(uuid,jsonb), salon.record_stock(uuid,jsonb) from public;
grant execute on function public.record_stock(uuid,jsonb), salon.record_stock(uuid,jsonb) to bos_runtime;

create function public.stock_history(item_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.stock_history($1)
$$;
revoke all on function public.stock_history(uuid), salon.stock_history(uuid) from public;
grant execute on function public.stock_history(uuid), salon.stock_history(uuid) to bos_runtime;

create function public.drawer_status() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.drawer_status()
$$;
revoke all on function public.drawer_status(), salon.drawer_status() from public;
grant execute on function public.drawer_status(), salon.drawer_status() to bos_runtime;

create function public.open_drawer(request_key uuid, opening jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.open_drawer($1,$2)
$$;
revoke all on function public.open_drawer(uuid,jsonb), salon.open_drawer(uuid,jsonb) from public;
grant execute on function public.open_drawer(uuid,jsonb), salon.open_drawer(uuid,jsonb) to bos_runtime;

-- cash_checkout.sql

-- Only this helper needs access to the managed storage schema.
create function salon.valid_evidence(path text) returns boolean
language sql stable security definer set search_path='' as $$
  select split_part(path,'/',1)=identity.uid()::text and exists(
    select from files.objects where bucket_id='receipts' and name=path)
$$;
revoke all on function salon.valid_evidence(text) from public,bos_runtime;
grant execute on function salon.valid_evidence(text) to bos_owner;

create table salon.checkout_policy (
  singleton boolean primary key default true check(singleton),
  limit_cents salon.lkr_cents not null default 0 check(limit_cents>=0)
);
insert into salon.checkout_policy default values;

create table salon.price_requests (
  id uuid primary key,
  actor uuid not null references salon.employees,
  bill jsonb not null,
  preview jsonb not null,
  posted_at timestamptz not null default now(),
  approved_by uuid references salon.employees,
  cancelled boolean not null default false
);
create index price_requests_actor on salon.price_requests(actor);
create index price_requests_approver on salon.price_requests(approved_by);

create table salon.invoices (
  id uuid primary key,
  number bigint generated always as identity unique,
  posted_at timestamptz not null default now(),
  cashier_id uuid not null references salon.employees,
  cashier text not null,
  approval_id uuid unique references salon.price_requests,
  total_cents salon.lkr_cents not null check(total_cents>0)
);
create index invoice_history on salon.invoices(posted_at desc);
create index cashier_history on salon.invoices(cashier_id,posted_at desc);
create table salon.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references salon.invoices,
  position int not null,
  item_id uuid not null references salon.catalog_items,
  name text not null,
  quantity int not null check(quantity>0),
  list_cents salon.lkr_cents not null check(list_cents>=0),
  unit_cents salon.lkr_cents not null check(unit_cents>=0),
  reason text check(length(trim(reason)) between 1 and 300),
  provider uuid references salon.employees,
  provider_name text,
  unique(invoice_id,position),
  check(list_cents=unit_cents or reason is not null)
);
create index line_item on salon.invoice_lines(item_id);
create index line_provider on salon.invoice_lines(provider);
alter table salon.stock_moves
  add column line_id uuid unique references salon.invoice_lines,
  drop constraint stock_moves_kind_check,
  drop constraint stock_moves_check,
  add check (case when kind='sale' then line_id is not null and units<0
    else line_id is null and ((kind='opening' and units>=0) or (kind='receipt' and units>0)
      or (kind='adjustment' and units<>0 and reason is not null)) end);

create table salon.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid unique not null references salon.invoices,
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  tendered_cents salon.lkr_cents not null check(tendered_cents>=amount_cents),
  posted_at timestamptz not null default now()
);
create table salon.expense_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 70),
  active boolean not null default true
);
create unique index category_name on salon.expense_categories(lower(name));
insert into salon.expense_categories(name) values ('Supplies'),('Utilities'),('Other');
create table salon.expenses (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references salon.employees,
  category_id uuid not null references salon.expense_categories,
  paid_on date not null,
  source text not null references salon.accounts check(source in ('drawer','bank')),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  note text check(length(note)<=300),
  evidence text,
  posted_at timestamptz not null default now(),
  reviewed_by uuid references salon.employees,
  reversal_reason text check(length(trim(reversal_reason)) between 1 and 300)
);
create index expense_actor on salon.expenses(actor,posted_at desc);
create index expense_history on salon.expenses(posted_at desc);
create index expense_category on salon.expenses(category_id);
create index expense_source on salon.expenses(source);
create index expense_reviewer on salon.expenses(reviewed_by);
create table salon.money_moves (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references salon.employees,
  account text not null references salon.accounts,
  session_id uuid references salon.drawer_sessions,
  posted_at timestamptz not null default now(),
  amount_cents salon.lkr_cents not null,
  payment_id uuid unique references salon.payments,
  expense_id uuid unique references salon.expenses,
  reverses uuid unique references salon.money_moves,
  check((account='drawer')=(session_id is not null)),
  check(num_nonnulls(payment_id,expense_id,reverses)=1),
  check(case when expense_id is not null then amount_cents<0 else amount_cents>0 end)
);
create index money_session on salon.money_moves(session_id);
create index money_actor on salon.money_moves(actor);
create index money_account on salon.money_moves(account,posted_at desc);

alter table salon.checkout_policy enable row level security;
alter table salon.price_requests enable row level security;
alter table salon.invoices enable row level security;
alter table salon.invoice_lines enable row level security;
alter table salon.payments enable row level security;
alter table salon.expense_categories enable row level security;
alter table salon.expenses enable row level security;
alter table salon.money_moves enable row level security;
revoke all on all tables in schema salon from public, bos_runtime;

create function salon.business_day() returns date language sql stable set search_path='' as $$
  select (now() at time zone 'Asia/Colombo')::date
$$;
create function salon.lock_drawer(target uuid) returns void language plpgsql set search_path='' as $$
begin
  perform from salon.drawer_sessions where id=target and closed_at is null
    and business_date=salon.business_day() for update;
  if not found then raise exception 'Open today’s drawer and refresh before posting.'; end if;
end $$;
create or replace function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),'previous_close_cents',
    (select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'session',(select jsonb_build_object('id',d.id,'business_date',d.business_date,
      'opened_by',e.name,'opened_at',d.opened_at,'opening_cents',d.opening_cents,
      'expected_cents',d.opening_cents+coalesce((select sum(amount_cents) from salon.money_moves where session_id=d.id),0))
      from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by where d.closed_at is null));
end $$;
create function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'limit_cents',(select limit_cents from salon.checkout_policy),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

-- Resolve names, performers and prices on the server for both approval and issue.
-- Take the drawer lock first and inventory locks in ID order, then read balances.
create function salon.quote(bill jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  l jsonb;
  item salon.catalog_items%rowtype;
  provider_id uuid;
  performer text;
  units_in int;
  price bigint;
  reason_in text;
  total salon.lkr_cents := 0;
  adjustment numeric := 0;
  result jsonb := '[]';
  products uuid[] := '{}';
begin
  if (bill->>'version')::uuid is null or jsonb_typeof(bill->'lines') is distinct from 'array'
    or jsonb_array_length(bill->'lines') not between 1 and 200 then raise invalid_parameter_value; end if;
  perform salon.lock_drawer((bill->>'session_id')::uuid);
  perform from salon.catalog_items where id in (
    select (x->>'item_id')::uuid from jsonb_array_elements(bill->'lines') x
  ) order by id for update;
  for l in select value from jsonb_array_elements(bill->'lines') loop
    select * into item from salon.catalog_items where id=(l->>'item_id')::uuid and active;
    if not found or item.price_cents is distinct from (l->>'list_cents')::bigint then
      raise exception 'Catalog changed. Refresh and check this bill.';
    end if;
    units_in := (l->>'quantity')::int;
    price := (l->>'unit_cents')::bigint;
    reason_in := nullif(btrim(l->>'reason',E' \t\n\r'),'');
    if units_in is null or units_in<=0 or price is null or price not between 0 and 99999999999
      or (item.price_cents<>price and reason_in is null) or length(reason_in)>300 then
      raise exception 'Check quantity, unit price and adjustment reason.';
    end if;
    performer := null;
    provider_id := (l->>'provider')::uuid;
    if item.kind='service' then
      select name into performer from salon.employees where id=provider_id and active for share;
      if not found or units_in<>1 then raise exception 'Choose a provider for each service.'; end if;
    else
      if provider_id is not null or item.id=any(products) then raise invalid_parameter_value; end if;
      products := array_append(products,item.id);
      if coalesce((select sum(units) from salon.stock_moves where item_id=item.id),0)<units_in then
        raise exception 'Insufficient stock. Check availability before retrying.';
      end if;
    end if;
    total := total+price*units_in;
    adjustment := adjustment+abs(price-item.price_cents)::numeric*units_in;
    result := result || jsonb_build_object('item_id',item.id,'name',item.name,'quantity',units_in,
      'list_cents',item.price_cents,'unit_cents',price,'reason',reason_in,
      'provider',provider_id,'provider_name',performer);
  end loop;
  if total<=0 then raise exception 'Cash total must be positive.'; end if;
  return jsonb_build_object('lines',result,'total_cents',total,'adjustment',adjustment);
end $$;

create function salon.request_price(request_key uuid,bill jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'price.requested',bill);
  target uuid := (bill->>'version')::uuid;
  preview jsonb;
begin
  if prior is not null then return prior; end if;
  preview := salon.quote(bill);
  if exists(select from salon.invoices where id=target) then raise invalid_parameter_value; end if;
  insert into salon.price_requests(id,actor,bill,preview) values(target,who,bill,preview);
  return salon.finish_write(who,request_key,'price.requested',bill,target);
end $$;

create function salon.price_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=salon.actor(false);
begin
  if who is null then raise insufficient_privilege; end if;
  return coalesce((select jsonb_agg(r.preview || jsonb_build_object('id',r.id,'posted_at',r.posted_at,
      'cashier',e.name,'approved',r.approved_by is not null) order by r.posted_at)
    from salon.price_requests r join salon.employees e on e.id=r.actor
    where (r.actor=who or salon.actor(true) is not null) and not r.cancelled
    and r.posted_at >= (salon.business_day()::timestamp at time zone 'Asia/Colombo')
    and not exists(select from salon.invoices i where i.id=r.id)),'[]');
end $$;

create function salon.receipt(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'number',i.number,'posted_at',i.posted_at,'cashier',i.cashier,
    'total_cents',i.total_cents,'tendered_cents',p.tendered_cents,'change_cents',p.tendered_cents-i.total_cents,
    'lines',(select jsonb_agg(to_jsonb(l) order by position) from salon.invoice_lines l where invoice_id=i.id))
  from salon.invoices i join salon.payments p on p.invoice_id=i.id where i.id=target
$$;
create function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb := payload->'bill';
  target uuid := (bill->>'version')::uuid;
  drawer uuid := (bill->>'session_id')::uuid;
  tender bigint := (payload->>'tendered_cents')::bigint;
  preview jsonb;
  total bigint;
  approval salon.price_requests%rowtype;
  payment uuid;
  threshold bigint;
begin
  if prior is not null then return salon.receipt(prior); end if;
  preview:=salon.quote(bill);
  total:=(preview->>'total_cents')::bigint;
  if tender is null or tender<total then raise exception 'Cash is short of the total.'; end if;
  select limit_cents into threshold from salon.checkout_policy for share;
  select * into approval from salon.price_requests where id=target for update;
  if found and (approval.actor<>who or approval.cancelled or approval.bill<>bill or approval.preview<>preview) then
    raise exception 'Bill changed. Request fresh approval.';
  end if;
  if (preview->>'adjustment')::numeric>threshold and approval.approved_by is null then
    raise exception 'Admin approval required for this version.';
  end if;
  insert into salon.invoices(id,cashier_id,cashier,approval_id,total_cents)
    select target,who,name,case when approval.approved_by is not null then target end,total
    from salon.employees where id=who;
  insert into salon.invoice_lines(invoice_id,position,item_id,name,quantity,list_cents,unit_cents,reason,provider,provider_name)
    select target,n,(l->>'item_id')::uuid,l->>'name',(l->>'quantity')::int,
      (l->>'list_cents')::bigint,(l->>'unit_cents')::bigint,l->>'reason',(l->>'provider')::uuid,l->>'provider_name'
    from jsonb_array_elements(preview->'lines') with ordinality x(l,n);
  insert into salon.stock_moves(item_id,kind,units,actor,line_id)
    select item_id,'sale',-quantity,who,id from salon.invoice_lines where invoice_id=target and provider is null;
  update salon.catalog_items set revision=revision+1 where id in
    (select item_id from salon.invoice_lines where invoice_id=target and provider is null);
  insert into salon.payments(invoice_id,amount_cents,tendered_cents) values(target,total,tender) returning id into payment;
  insert into salon.money_moves(actor,account,session_id,amount_cents,payment_id)
    values(who,'drawer',drawer,total,payment);
  perform salon.finish_write(who,request_key,'issue_invoice',payload,target);
  return salon.receipt(target);
end $$;

create function salon.expense_entry(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select to_jsonb(x)||jsonb_build_object('actor',e.name,'reviewed_by',r.name,'category',c.name)
  from salon.expenses x join salon.expense_categories c on c.id=x.category_id
  join salon.employees e on e.id=x.actor left join salon.employees r on r.id=x.reviewed_by
  where x.id=target
$$;
create function salon.record_expense(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.actor(false);
  prior uuid := salon.begin_write(who,request_key,'record_expense',payload);
  account_in text := payload->>'source';
  drawer uuid := (payload->>'session_id')::uuid;
  category uuid := (payload->>'category_id')::uuid;
  evidence_in text := payload->>'evidence';
  paid date := (payload->>'paid_on')::date;
  amount bigint := (payload->>'amount_cents')::bigint;
  target uuid;
begin
  if prior is not null then return salon.expense_entry(prior); end if;
  if account_in='drawer' then perform salon.lock_drawer(drawer);
  elsif account_in is distinct from 'bank' or drawer is not null then raise invalid_parameter_value; end if;
  perform from salon.expense_categories where id=category and active for share;
  if not found or amount is null or amount<=0 or paid is null or not isfinite(paid) or paid>salon.business_day() then
    raise exception 'Check the expense date, amount and category.';
  end if;
  if evidence_in is not null and salon.valid_evidence(evidence_in) is not true then raise insufficient_privilege; end if;
  insert into salon.expenses(actor,category_id,paid_on,source,amount_cents,note,evidence)
    values(who,category,paid,account_in,amount,nullif(trim(payload->>'note'),''),evidence_in) returning id into target;
  insert into salon.money_moves(actor,account,session_id,amount_cents,expense_id)
    values(who,account_in,drawer,-amount,target);
  perform salon.finish_write(who,request_key,'record_expense',payload,target);
  return salon.expense_entry(target);
end $$;

-- Serialize with the original transaction, including when a response was lost in flight.
create function salon.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior uuid := salon.begin_write(salon.actor(false),request_key,operation,payload);
begin
  if prior is null then return null; end if;
  case operation
    when 'issue_invoice' then return salon.receipt(prior);
    when 'record_expense' then return salon.expense_entry(prior);
    else raise invalid_parameter_value;
  end case;
end $$;

create function salon.transaction_history(kind text,search text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  admin_view boolean:=salon.actor(true) is not null;
  since_time timestamptz:=salon.business_day()::timestamp at time zone 'Asia/Colombo';
  term text:='%'||trim(search)||'%';
begin
  if who is null then raise insufficient_privilege; end if;
  if kind='bills' then
    return coalesce((select jsonb_agg(salon.receipt(id) order by posted_at desc)
      from salon.invoices i where (admin_view or (cashier_id=who and posted_at>=since_time))
      and (number::text like term or cashier ilike term or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;

create function salon.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := case when action='cancel_price' then salon.actor(false) else salon.require_admin() end;
  prior uuid := salon.begin_write(who,request_key,action,payload);
  target uuid := (payload->>'id')::uuid;
  original salon.money_moves%rowtype;
  drawer uuid;
  reason text := nullif(trim(payload->>'reason'),'');
begin
  if prior is not null then return prior; end if;
  case action
    when 'set_limit' then
      update salon.checkout_policy set limit_cents=(payload->>'limit_cents')::bigint;
      target:=request_key;
    when 'approve_price','cancel_price' then
      update salon.price_requests r set cancelled=action='cancel_price',
        approved_by=case when action='approve_price' then who else approved_by end
      where id=target and not cancelled and
        ((action='approve_price' and approved_by is null) or (action='cancel_price' and actor=who))
        and not exists(select from salon.invoices where id=r.id);
      if not found then raise exception 'This request is no longer available.'; end if;
    when 'add_category' then
      insert into salon.expense_categories(name) values(trim(payload->>'name')) returning id into target;
    when 'toggle_category' then
      update salon.expense_categories set active=(payload->>'active')::boolean where id=target;
      if not found then raise invalid_parameter_value; end if;
    when 'review_expense' then
      update salon.expenses set reviewed_by=who where id=target and reviewed_by is null and reversal_reason is null;
      if not found then raise invalid_parameter_value; end if;
    when 'reverse_expense' then
      if reason is null then raise invalid_parameter_value; end if;
      select * into original from salon.money_moves where expense_id=target;
      if not found then raise invalid_parameter_value; end if;
      if original.account='drawer' then
        select id into drawer from salon.drawer_sessions where closed_at is null;
        perform salon.lock_drawer(drawer);
      end if;
      update salon.expenses set reversal_reason=reason where id=target and reversal_reason is null;
      if not found then raise exception 'Expense already reversed.'; end if;
      insert into salon.money_moves(actor,account,session_id,amount_cents,reverses)
        values(who,original.account,drawer,-original.amount_cents,original.id);
    else raise invalid_parameter_value;
  end case;
  return salon.finish_write(who,request_key,action,payload,target);
end $$;

create function public.checkout_settings() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.checkout_settings()
$$;
revoke all on function public.checkout_settings(), salon.checkout_settings() from public;
grant execute on function public.checkout_settings(), salon.checkout_settings() to bos_runtime;

create function public.price_queue() returns jsonb
language sql security invoker set search_path='' as $$
  select salon.price_queue()
$$;
revoke all on function public.price_queue(), salon.price_queue() from public;
grant execute on function public.price_queue(), salon.price_queue() to bos_runtime;

create function public.request_price(request_key uuid,bill jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.request_price($1,$2)
$$;
revoke all on function public.request_price(uuid,jsonb), salon.request_price(uuid,jsonb) from public;
grant execute on function public.request_price(uuid,jsonb), salon.request_price(uuid,jsonb) to bos_runtime;

create function public.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.issue_invoice($1,$2)
$$;
revoke all on function public.issue_invoice(uuid,jsonb), salon.issue_invoice(uuid,jsonb) from public;
grant execute on function public.issue_invoice(uuid,jsonb), salon.issue_invoice(uuid,jsonb) to bos_runtime;

create function public.record_expense(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.record_expense($1,$2)
$$;
revoke all on function public.record_expense(uuid,jsonb), salon.record_expense(uuid,jsonb) from public;
grant execute on function public.record_expense(uuid,jsonb), salon.record_expense(uuid,jsonb) to bos_runtime;

create function public.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.posting_result($1,$2,$3)
$$;
revoke all on function public.posting_result(uuid,text,jsonb), salon.posting_result(uuid,text,jsonb) from public;
grant execute on function public.posting_result(uuid,text,jsonb), salon.posting_result(uuid,text,jsonb) to bos_runtime;

create function public.transaction_history(kind text,search text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.transaction_history($1,$2)
$$;
revoke all on function public.transaction_history(text,text), salon.transaction_history(text,text) from public;
grant execute on function public.transaction_history(text,text), salon.transaction_history(text,text) to bos_runtime;

create function public.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.checkout_action($1,$2,$3)
$$;
revoke all on function public.checkout_action(uuid,text,jsonb), salon.checkout_action(uuid,text,jsonb) from public;
grant execute on function public.checkout_action(uuid,text,jsonb), salon.checkout_action(uuid,text,jsonb) to bos_runtime;

-- customers_and_visits.sql

create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
grant usage on schema extensions to bos_owner;

-- Only an invalidation counter is published. Read the actual day through the checked RPC.
create table public.calendar_revision (
  singleton boolean primary key default true check(singleton),
  revision bigint not null default 0
);
insert into public.calendar_revision default values;
alter table public.calendar_revision enable row level security;
revoke all on public.calendar_revision from public, bos_runtime;
grant select on public.calendar_revision to bos_runtime;
grant select,update on public.calendar_revision to bos_owner;
create policy calendar_read on public.calendar_revision for select to bos_runtime
  using ((select salon.actor(false)) is not null);
create policy calendar_notify on public.calendar_revision for all to bos_owner using (true) with check (true);

set local search_path=pg_catalog,extensions,public;
create table salon.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 100),
  mobile text not null check(mobile ~ '^\+947[0-9]{8}$'),
  birthday date check(isfinite(birthday) and birthday >= date '0001-01-01'),
  marketing boolean not null default false,
  revision int not null default 1
);
create index customer_mobile on salon.customers(mobile);
create index customer_name on salon.customers(lower(name));

create table salon.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references salon.customers,
  status text not null default 'booked' check(status in
    ('booked','checked_in','in_service','completed','cancelled','no_show')),
  revision int not null default 1,
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  bill_id uuid unique,
  check(bill_id is null or status='completed')
);
create index visit_customer on salon.appointments(customer_id,starts_at desc);
create index visit_calendar on salon.appointments(starts_at);
create table salon.shifts (
  employee_id uuid not null references salon.employees,
  day date not null,
  opens time not null,
  closes time not null check(closes>opens),
  primary key(employee_id,day)
);
-- Timed leave and calendar blocks compete with visits for the same resource.
create table salon.appointment_slots (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references salon.appointments,
  item_id uuid references salon.catalog_items,
  employee_id uuid not null references salon.employees,
  kind text not null check(kind in ('service','leave','block')),
  during tstzrange not null check(not isempty(during) and lower_inc(during) and not upper_inc(during)),
  active boolean not null default true,
  check((kind='service')=(appointment_id is not null) and (kind='service')=(item_id is not null)),
  exclude using gist (employee_id with =, during with &&) where (active)
);
create index slot_visit on salon.appointment_slots(appointment_id);
create index slot_employee on salon.appointment_slots(employee_id);
create index slot_item on salon.appointment_slots(item_id);
alter table salon.invoices
  add column appointment_id uuid unique references salon.appointments,
  add column customer_id uuid references salon.customers;
create index invoice_customer on salon.invoices(customer_id);
alter table salon.customers enable row level security;
alter table salon.appointments enable row level security;
alter table salon.shifts enable row level security;
alter table salon.appointment_slots enable row level security;
revoke all on salon.customers,salon.appointments,salon.shifts,salon.appointment_slots from public,bos_runtime;

create function salon.mobile_number(input text) returns text
language sql immutable set search_path='' as $$
  select regexp_replace(regexp_replace(input,'[ ()-]','','g'),'^(\+94|94|0)?(7[0-9]{8})$','+94\2')
$$;
create function salon.save_customer(request_key uuid,profile jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'customer.saved',profile);
  target uuid:=(profile->>'id')::uuid;
  phone text:=salon.mobile_number(profile->>'mobile');
  dob date:=nullif(profile->>'birthday','')::date;
  opt_in boolean:=(profile->>'marketing')::boolean;
  label text:=trim(profile->>'name');
begin
  if prior is not null then return prior; end if;
  if profile - array['id','revision','name','mobile','birthday','marketing','allow_shared'] <> '{}'
     or phone is null or phone !~ '^\+947[0-9]{8}$' or dob>salon.business_day()
     or nullif(label,'') is null or opt_in is null then raise invalid_parameter_value; end if;
  -- Serialize duplicate checks without imposing uniqueness on a family phone.
  perform pg_advisory_xact_lock(hashtextextended(phone,1));
  if (profile->>'allow_shared')::boolean is not true and exists(
    select from salon.customers where mobile=phone and id is distinct from target
  ) then raise exception 'A profile already uses this mobile. Check the matches or confirm a shared number.'; end if;
  if target is null then
    insert into salon.customers(name,mobile,birthday,marketing) values(label,phone,dob,opt_in) returning id into target;
  else
    update salon.customers set name=label,mobile=phone,birthday=dob,marketing=opt_in,revision=revision+1
      where id=target and revision=(profile->>'revision')::int;
    if not found then raise exception 'Profile changed. Reopen it before saving.'; end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  return salon.finish_write(who,request_key,'customer.saved',profile,target);
end $$;

create function salon.find_customers(search text,mode text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  term text:=trim(search);
  phone text:=salon.mobile_number(term);
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  if mode in ('duplicates','birthdays') then perform salon.require_admin();
  elsif mode is distinct from 'search' then raise invalid_parameter_value; end if;
  return coalesce((select jsonb_agg(to_jsonb(matches)) from (
    select c.*, exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id) as shared
    from salon.customers c where case mode
      when 'duplicates' then exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id)
      when 'birthdays' then c.birthday is not null
      else strpos(lower(c.name),lower(term))>0 or c.mobile=phone or
        (term ~ '[0-9]' and strpos(c.mobile,regexp_replace(regexp_replace(term,'[^0-9]','','g'),'^0','94'))>0)
      end
    order by case when mode='duplicates' then c.mobile end, c.mobile=phone desc,lower(c.name),c.id
    limit case when mode='search' then 50 end
  ) matches),'[]');
end $$;

create function salon.visit_lines(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_agg(jsonb_build_object('item_id',s.item_id,'name',i.name,'employee_id',e.id,
    'performer',e.name,'minutes',extract(epoch from upper(s.during)-lower(s.during))/60)
    order by lower(s.during))
  from salon.appointment_slots s join salon.catalog_items i on s.item_id=i.id
  join salon.employees e on e.id=s.employee_id where s.appointment_id=target
$$;
create function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',i.number,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;
create function salon.customer_visits(customer_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null or customer_id is null then raise insufficient_privilege; end if;
  return salon.visits(null,customer_id);
end $$;
create function salon.day_schedule(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=day::date;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('visits',salon.visits(d,null),'roster',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
      'start',to_char(coalesce(h.opens,e.shift_start),'HH24:MI'),
      'end',to_char(coalesce(h.closes,e.shift_end),'HH24:MI'),'custom',h.day is not null) order by e.name,e.id)
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d where e.active),'[]'),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'employee',e.name,'kind',s.kind,
      'start',lower(s.during),'end',upper(s.during)) order by lower(s.during))
      from salon.appointment_slots s join salon.employees e on e.id=s.employee_id
      where s.active and s.kind<>'service' and (lower(s.during) at time zone 'Asia/Colombo')::date=d),'[]'));
end $$;

create function salon.book_visit(request_key uuid,visit jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'visit.booked',visit);
  target uuid:=(visit->>'id')::uuid;
  customer uuid:=(visit->>'customer_id')::uuid;
  d date:=(visit->>'day')::date;
  first_time timestamptz:=(d+(visit->>'start')::time) at time zone 'Asia/Colombo';
  slot_start timestamptz:=first_time;
  slot_end timestamptz;
  line jsonb;
  stylist uuid;
  service uuid;
  minutes int;
  shift_open time;
  shift_close time;
begin
  if prior is not null then return prior; end if;
  if jsonb_typeof(visit->'lines') is distinct from 'array' or jsonb_array_length(visit->'lines') not between 1 and 30
      or first_time is null or not isfinite(d) or d<salon.business_day()
      or visit->>'start' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise invalid_parameter_value; end if;
  if target is null then
    insert into salon.appointments(customer_id,starts_at,ends_at) values(customer,first_time,first_time+interval '1 minute')
      returning id into target;
  else
    update salon.appointments set starts_at=first_time,ends_at=first_time+interval '1 minute',revision=revision+1
      where id=target and status='booked' and revision=(visit->>'revision')::int and customer_id=customer;
    if not found then raise exception 'This visit changed. Refresh the calendar.'; end if;
    delete from salon.appointment_slots where appointment_id=target;
  end if;
  -- Lock all assigned staff in deterministic order, including against day-shift edits.
  perform from salon.employees where id in (
    select (x->>'employee_id')::uuid from jsonb_array_elements(visit->'lines') x
  ) order by id for share;
  for line in select value from jsonb_array_elements(visit->'lines') loop
    stylist:=(line->>'employee_id')::uuid;
    service:=(line->>'item_id')::uuid;
    select duration_min into minutes from salon.catalog_items where id=service and active and kind='service' for share;
    if not found then raise exception 'Select an active service.'; end if;
    slot_end:=slot_start+make_interval(mins=>minutes);
    select coalesce(h.opens,e.shift_start),coalesce(h.closes,e.shift_end) into shift_open,shift_close
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d
      where e.id=stylist and e.active;
    if not found or slot_start<((d+shift_open) at time zone 'Asia/Colombo')
        or slot_end>((d+shift_close) at time zone 'Asia/Colombo') then
      raise exception 'The service falls outside the employee’s shift.';
    end if;
    insert into salon.appointment_slots(appointment_id,item_id,employee_id,kind,during)
      values(target,service,stylist,'service',tstzrange(slot_start,slot_end,'[)'));
    slot_start:=slot_end;
  end loop;
  update salon.appointments set ends_at=slot_end where id=target;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'visit.booked',visit,target);
end $$;

create function salon.set_availability(request_key uuid,entry jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'availability.saved',entry);
  stylist uuid:=(entry->>'employee_id')::uuid;
  op text:=entry->>'kind';
  d date:=(entry->>'day')::date;
  start_time time:=(entry->>'start')::time;
  end_time time:=(entry->>'end')::time;
  period tstzrange;
  target uuid;
begin
  if prior is not null then return prior; end if;
  if op='release' then
    update salon.appointment_slots set active=false where id=(entry->>'id')::uuid and active and kind<>'service'
      returning id into target;
    if not found then raise exception 'This block has changed. Refresh the calendar.'; end if;
  else
    perform from salon.employees where id=stylist and active for update;
    if not found or not isfinite(d) or d is null or d<salon.business_day() then raise invalid_parameter_value; end if;
    if op='reset' then
      select shift_start,shift_end into start_time,end_time from salon.employees where id=stylist;
    end if;
    if start_time is null or end_time is null or start_time>=end_time then
      raise exception 'The end must be after the start.';
    end if;
    period:=tstzrange((d+start_time) at time zone 'Asia/Colombo',(d+end_time) at time zone 'Asia/Colombo','[)');
    if op in ('shift','reset') then
      if exists(select from salon.appointment_slots s where s.employee_id=stylist and active and kind='service'
        and (lower(during) at time zone 'Asia/Colombo')::date=d and not during <@ period)
        then raise exception 'This shift would exclude an appointment.'; end if;
      delete from salon.shifts where employee_id=stylist and day=d;
      if op='shift' then insert into salon.shifts values(stylist,d,start_time,end_time); end if;
      target:=stylist;
    elsif op in ('block','leave') then
      insert into salon.appointment_slots(employee_id,kind,during) values(stylist,op,period) returning id into target;
    else raise invalid_parameter_value; end if;
  end if;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'availability.saved',entry,target);
end $$;

create function salon.visit_action(request_key uuid,change jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  op text:=change->>'action';
  prior uuid:=salon.begin_write(who,request_key,'visit.'||op,change);
  v salon.appointments%rowtype;
  target uuid;
begin
  if prior is not null then return prior; end if;
  select * into v from salon.appointments where id=(change->>'id')::uuid for update;
  if not found then raise invalid_parameter_value; end if;
  if op='create_bill' and v.status='completed' then
    target:=coalesce(v.bill_id,gen_random_uuid());
    if v.bill_id is null then
      update salon.appointments set bill_id=target,revision=revision+1 where id=v.id;
    end if;
  else
    if v.revision is distinct from (change->>'revision')::int or op is null or not (
      (v.status='booked' and op in ('checked_in','cancelled','no_show')) or
      (v.status='checked_in' and op in ('in_service','cancelled')) or
      (v.status='in_service' and op='completed')
    ) then raise exception 'Invalid or outdated status. Refresh the calendar.'; end if;
    target:=v.id;
    update salon.appointments set status=op,revision=revision+1 where id=target;
    if op in ('cancelled','no_show') then
      update salon.appointment_slots set active=false where appointment_id=target;
    end if;
  end if;
  update public.calendar_revision set revision=revision+1;
  return salon.finish_write(who,request_key,'visit.'||op,change,target);
end $$;

-- Reuse Phase 3 inside the same transaction. Only the checked wrapper may call the old function.
alter function salon.issue_invoice(uuid,jsonb) rename to post_cash;
revoke all on function salon.post_cash(uuid,jsonb) from public,bos_runtime;
create function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb:=payload->'bill';
  customer uuid:=(bill->>'customer_id')::uuid;
  visit_id uuid:=(bill->>'appointment_id')::uuid;
  v salon.appointments%rowtype;
  result jsonb;
  services jsonb;
begin
  if prior is not null then return salon.receipt(prior); end if;
  if visit_id is not null or bill->>'bill_id' is not null then
    select * into v from salon.appointments where id=visit_id for update;
    if not found or v.status<>'completed' or v.bill_id is null
      or v.bill_id is distinct from (bill->>'bill_id')::uuid or v.customer_id is distinct from customer then
      raise exception 'Open the completed visit from the calendar.';
    end if;
    if exists(select from salon.invoices where appointment_id=v.id) then
      raise exception 'This visit has already been paid. Check the receipt before taking cash.';
    end if;
  elsif customer is not null and not exists(select from salon.customers where id=customer) then
    raise exception 'Select an existing customer.';
  end if;
  result:=salon.post_cash(request_key,payload);
  if visit_id is not null then
    select jsonb_agg(jsonb_build_array(item_id,provider) order by position) into services
      from salon.invoice_lines where invoice_id=(result->>'id')::uuid and provider is not null;
    if services is distinct from (select jsonb_agg(jsonb_build_array(item_id,employee_id) order by lower(during))
        from salon.appointment_slots where appointment_id=visit_id and active) then
      raise exception 'Keep all booked services and their assigned performers.';
    end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  if customer is not null then
    update salon.invoices set customer_id=customer,appointment_id=visit_id where id=(result->>'id')::uuid;
  end if;
  return result;
end $$;

create or replace function public.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.issue_invoice($1,$2)
$$;
grant execute on function salon.issue_invoice(uuid,jsonb) to bos_runtime;

create function public.save_customer(request_key uuid,profile jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.save_customer($1,$2)
$$;
revoke all on function public.save_customer(uuid,jsonb), salon.save_customer(uuid,jsonb) from public;
grant execute on function public.save_customer(uuid,jsonb), salon.save_customer(uuid,jsonb) to bos_runtime;

create function public.find_customers(search text,mode text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.find_customers($1,$2)
$$;
revoke all on function public.find_customers(text,text), salon.find_customers(text,text) from public;
grant execute on function public.find_customers(text,text), salon.find_customers(text,text) to bos_runtime;

create function public.customer_visits(customer_id uuid) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.customer_visits($1)
$$;
revoke all on function public.customer_visits(uuid), salon.customer_visits(uuid) from public;
grant execute on function public.customer_visits(uuid), salon.customer_visits(uuid) to bos_runtime;

create function public.day_schedule(day text) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.day_schedule($1)
$$;
revoke all on function public.day_schedule(text), salon.day_schedule(text) from public;
grant execute on function public.day_schedule(text), salon.day_schedule(text) to bos_runtime;

create function public.book_visit(request_key uuid,visit jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.book_visit($1,$2)
$$;
revoke all on function public.book_visit(uuid,jsonb), salon.book_visit(uuid,jsonb) from public;
grant execute on function public.book_visit(uuid,jsonb), salon.book_visit(uuid,jsonb) to bos_runtime;

create function public.set_availability(request_key uuid,entry jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.set_availability($1,$2)
$$;
revoke all on function public.set_availability(uuid,jsonb), salon.set_availability(uuid,jsonb) from public;
grant execute on function public.set_availability(uuid,jsonb), salon.set_availability(uuid,jsonb) to bos_runtime;

create function public.visit_action(request_key uuid,change jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.visit_action($1,$2)
$$;
revoke all on function public.visit_action(uuid,jsonb), salon.visit_action(uuid,jsonb) from public;
grant execute on function public.visit_action(uuid,jsonb), salon.visit_action(uuid,jsonb) to bos_runtime;

-- screen_details.sql

-- Keep the checked read RPCs and their grants. Calendar lists only need a masked mobile.
create or replace function salon.find_customers(search text,mode text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  term text:=trim(search);
  phone text:=salon.mobile_number(term);
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  if mode in ('duplicates','birthdays') then perform salon.require_admin();
  elsif mode is distinct from 'search' then raise invalid_parameter_value; end if;
  return coalesce((select jsonb_agg(to_jsonb(matches)) from (
    select c.*,stats.visits,stats.last_visit, exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id) as shared
    from salon.customers c
    cross join lateral (
      select count(*) as visits, (max(a.starts_at) at time zone 'Asia/Colombo')::date as last_visit
      from salon.appointments a where a.customer_id=c.id and a.status='completed'
    ) stats where case mode
      when 'duplicates' then exists(select from salon.customers s where s.mobile=c.mobile and s.id<>c.id)
      when 'birthdays' then c.birthday is not null
      else strpos(lower(c.name),lower(term))>0 or c.mobile=phone or
        (term ~ '[0-9]' and strpos(c.mobile,regexp_replace(regexp_replace(term,'[^0-9]','','g'),'^0','94'))>0)
      end
    order by case when mode='duplicates' then c.mobile end, c.mobile=phone desc,stats.last_visit desc nulls last,lower(c.name),c.id
    limit case when mode='search' then 50 end
  ) matches),'[]');
end $$;

create or replace function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,
    'mobile_hint','0'||substr(c.mobile,4,2)||' ••• '||right(c.mobile,4),'total_cents',i.total_cents,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',i.number,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;

create or replace function salon.day_schedule(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=day::date;
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('visits',salon.visits(d,null),'roster',
    coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,
      'start',to_char(coalesce(h.opens,e.shift_start),'HH24:MI'),
      'end',to_char(coalesce(h.closes,e.shift_end),'HH24:MI'),'custom',h.day is not null) order by e.name,e.id)
      from salon.employees e left join salon.shifts h on h.employee_id=e.id and h.day=d where e.active),'[]'),
    'blocks',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'employee',e.name,'employee_id',e.id,'kind',s.kind,
      'start',lower(s.during),'end',upper(s.during)) order by lower(s.during))
      from salon.appointment_slots s join salon.employees e on e.id=s.employee_id
      where s.active and s.kind<>'service' and (lower(s.during) at time zone 'Asia/Colombo')::date=d),'[]'));
end $$;

create or replace function salon.transaction_history(kind text,search text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  admin_view boolean:=salon.actor(true) is not null;
  since_time timestamptz:=salon.business_day()::timestamp at time zone 'Asia/Colombo';
  term text:='%'||trim(search)||'%';
begin
  if who is null then raise insufficient_privilege; end if;
  if kind='bills' then
    return coalesce((select jsonb_agg(salon.receipt(i.id) || case when c.id is null then '{}'::jsonb
        else jsonb_build_object('customer',c.name) end order by i.posted_at desc)
      from salon.invoices i left join salon.customers c on c.id=i.customer_id where (admin_view or (cashier_id=who and posted_at>=since_time))
      and (number::text like term or ('#FS-'||number::text) ilike term or c.name ilike term or cashier ilike term or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;

-- transfers_and_refunds.sql

-- Keep reports separate from actual collections. A rejected report remains in history.
create table salon.transfers (
  id uuid primary key default gen_random_uuid(),
  attempt bigint generated always as identity,
  invoice_id uuid not null references salon.invoices,
  actor uuid not null references salon.employees,
  reference text not null check(length(reference) between 1 and 100 and reference ~ '[^[:space:]]'),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  reported_at timestamptz not null check(isfinite(reported_at)),
  created_at timestamptz not null default now(),
  decision text check(decision in ('verified','rejected')),
  decided_by uuid references salon.employees,
  decided_at timestamptz,
  bank_entry text check(length(bank_entry) between 1 and 100 and bank_entry ~ '[^[:space:]]'),
  rejection text check(length(rejection) between 1 and 300 and rejection ~ '[^[:space:]]'),
  check(num_nonnulls(decision,decided_by,decided_at) in (0,3)),
  check((decision is not distinct from 'verified')=(bank_entry is not null)),
  check((decision is not distinct from 'rejected')=(rejection is not null))
);
create unique index one_live_transfer on salon.transfers(invoice_id) where decision is distinct from 'rejected';
create unique index unique_statement_credit on salon.transfers(upper(regexp_replace(bank_entry,'[[:space:]]','','g')))
  where bank_entry is not null;
create index transfer_history on salon.transfers(invoice_id,attempt desc);
create index transfer_actor on salon.transfers(actor);
create index transfer_review on salon.transfers(decided_by);
alter table salon.payments
  add column transfer_id uuid unique references salon.transfers,
  alter column tendered_cents drop not null,
  add check ((transfer_id is null)=(tendered_cents is not null));

create table salon.credits (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references salon.invoices,
  actor uuid not null references salon.employees,
  posted_at timestamptz not null default now(),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  reason text not null check(length(reason) between 1 and 300 and reason ~ '[^[:space:]]')
);
create index credit_invoice on salon.credits(invoice_id);
create index credit_actor on salon.credits(actor);
create table salon.credit_lines (
  credit_id uuid not null references salon.credits,
  line_id uuid not null references salon.invoice_lines,
  quantity int not null check(quantity>0),
  returned int not null check(returned between 0 and quantity),
  primary key(credit_id,line_id)
);
create index credited_line on salon.credit_lines(line_id);
alter table salon.stock_moves add column credit_id uuid references salon.credits;
create index stock_credit on salon.stock_moves(credit_id) where credit_id is not null;
alter table salon.money_moves
  add column credit_id uuid unique references salon.credits,
  drop constraint money_moves_check1,
  drop constraint money_moves_check2,
  add check(num_nonnulls(payment_id,expense_id,reverses,credit_id)=1),
  add check(case when expense_id is not null or credit_id is not null then amount_cents<0 else amount_cents>0 end);
alter table salon.transfers enable row level security;
alter table salon.credits enable row level security;
alter table salon.credit_lines enable row level security;
revoke all on salon.transfers,salon.credits,salon.credit_lines from public,bos_runtime;

create or replace function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'transfers_enabled',true,
    'limit_cents',(select limit_cents from salon.checkout_policy),
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

create or replace function salon.receipt(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',i.id,'number',i.number,'posted_at',i.posted_at,'cashier',i.cashier,
    'total_cents',i.total_cents,'tendered_cents',p.tendered_cents,'change_cents',p.tendered_cents-i.total_cents,
    'paid_at',p.posted_at,'outstanding_cents',case when p.id is null then i.total_cents else 0 end,
    'status',case when p.id is not null then 'paid' when t.decision='rejected' then 'rejected' else 'pending' end,
    'method',case when p.id is not null and p.transfer_id is null then 'cash' else 'bank' end,
    'transfer',case when t.id is not null then jsonb_build_object(
      'id',t.id,'reference',t.reference,'amount_cents',t.amount_cents,'reported_at',t.reported_at,
      'rejection',t.rejection,'decided_at',t.decided_at,'reviewer',reviewer.name,
      'bank_entry',case when salon.actor(true) is not null then t.bank_entry end) end,
    'credits',coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.id,'amount_cents',c.amount_cents,'reason',c.reason,'posted_at',c.posted_at,
      'source',m.account,'paid_at',m.posted_at,
      'lines',(select jsonb_agg(jsonb_build_object('line_id',cl.line_id,'quantity',cl.quantity,'returned',cl.returned))
        from salon.credit_lines cl where cl.credit_id=c.id)) order by c.posted_at,c.id)
      from salon.credits c left join salon.money_moves m on m.credit_id=c.id where c.invoice_id=i.id),'[]'),
    'lines',(select jsonb_agg(to_jsonb(l) order by position) from salon.invoice_lines l where invoice_id=i.id))
  from salon.invoices i left join salon.payments p on p.invoice_id=i.id
  left join lateral (select * from salon.transfers where invoice_id=i.id order by attempt desc limit 1) t on true
  left join salon.employees reviewer on reviewer.id=t.decided_by
  where i.id=target
$$;

-- Caller holds the invoice lock (or has just inserted the invoice).
create function salon.take_payment(target uuid,who uuid,total bigint,drawer uuid,payload jsonb) returns void
language plpgsql set search_path='' as $$
declare
  report jsonb:=payload->'transfer';
  tender bigint:=(payload->>'tendered_cents')::bigint;
  payment uuid;
begin
  if report is not null then
    if tender is not null or (report->>'amount_cents')::bigint is distinct from total
      or coalesce(report->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(report->>'reference','') !~ '[^[:space:]]' then
      raise exception 'Enter the full transfer amount, reference and Colombo time.';
    end if;
    insert into salon.transfers(invoice_id,actor,reference,amount_cents,reported_at)
      values(target,who,trim(report->>'reference'),total,
        (salon.business_day()+(report->>'time')::time) at time zone 'Asia/Colombo');
  else
    if tender is null or tender<total then raise exception 'Cash is short of the total.'; end if;
    insert into salon.payments(invoice_id,amount_cents,tendered_cents) values(target,total,tender) returning id into payment;
    insert into salon.money_moves(actor,account,session_id,amount_cents,payment_id)
      values(who,'drawer',drawer,total,payment);
  end if;
end $$;

create or replace function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb:=payload->'bill';
  customer uuid:=(bill->>'customer_id')::uuid;
  visit_id uuid:=(bill->>'appointment_id')::uuid;
  v salon.appointments%rowtype;
  target uuid:=(bill->>'version')::uuid;
  preview jsonb;
  total bigint;
  threshold bigint;
  approval salon.price_requests%rowtype;
  services jsonb;
begin
  if prior is not null then return salon.receipt(prior); end if;
  if visit_id is not null or bill->>'bill_id' is not null then
    select * into v from salon.appointments where id=visit_id for update;
    if not found or v.status<>'completed' or v.bill_id is null
      or v.bill_id is distinct from (bill->>'bill_id')::uuid or v.customer_id is distinct from customer then
      raise exception 'Open the completed visit from the calendar.';
    end if;
    if exists(select from salon.invoices where appointment_id=v.id) then
      raise exception 'This visit has already been billed. Check payment status first.';
    end if;
  elsif customer is not null and not exists(select from salon.customers where id=customer) then
    raise exception 'Select an existing customer.';
  end if;
  preview:=salon.quote(bill);
  total:=(preview->>'total_cents')::bigint;
  select limit_cents into threshold from salon.checkout_policy for share;
  select * into approval from salon.price_requests where id=target for update;
  if found and (approval.actor<>who or approval.cancelled or approval.bill<>bill or approval.preview<>preview) then
    raise exception 'Bill changed. Request fresh approval.';
  end if;
  if (preview->>'adjustment')::numeric>threshold and approval.approved_by is null then
    raise exception 'Admin approval required for this version.';
  end if;
  insert into salon.invoices(id,cashier_id,cashier,approval_id,total_cents)
    select target,who,name,case when approval.approved_by is not null then target end,total
    from salon.employees where id=who;
  insert into salon.invoice_lines(invoice_id,position,item_id,name,quantity,list_cents,unit_cents,reason,provider,provider_name)
    select target,n,(l->>'item_id')::uuid,l->>'name',(l->>'quantity')::int,
      (l->>'list_cents')::bigint,(l->>'unit_cents')::bigint,l->>'reason',(l->>'provider')::uuid,l->>'provider_name'
    from jsonb_array_elements(preview->'lines') with ordinality x(l,n);
  insert into salon.stock_moves(item_id,kind,units,actor,line_id)
    select item_id,'sale',-quantity,who,id from salon.invoice_lines where invoice_id=target and provider is null;
  update salon.catalog_items set revision=revision+1 where id in
    (select item_id from salon.invoice_lines where invoice_id=target and provider is null);
  if visit_id is not null then
    select jsonb_agg(jsonb_build_array(item_id,provider) order by position) into services
      from salon.invoice_lines where invoice_id=target and provider is not null;
    if services is distinct from (select jsonb_agg(jsonb_build_array(item_id,employee_id) order by lower(during))
        from salon.appointment_slots where appointment_id=visit_id and active) then
      raise exception 'Keep all booked services and their assigned performers.';
    end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  if customer is not null then
    update salon.invoices set customer_id=customer,appointment_id=visit_id where id=target;
  end if;
  perform salon.take_payment(target,who,total,(bill->>'session_id')::uuid,payload);
  perform salon.finish_write(who,request_key,'issue_invoice',payload,target);
  return salon.receipt(target);
end $$;
drop function salon.post_cash(uuid,jsonb);

create or replace function salon.visits(day date,customer uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'revision',a.revision,'customer_id',c.id,
    'customer',c.name,
    'mobile_hint','0'||substr(c.mobile,4,2)||' ••• '||right(c.mobile,4),'total_cents',i.total_cents,'status',a.status,'starts_at',a.starts_at,'ends_at',a.ends_at,
    'bill_id',a.bill_id,'receipt',case when p.id is not null then i.number end,
    'outstanding',case when i.id is not null and p.id is null then
      case when exists(select from salon.transfers t where t.invoice_id=i.id and t.decision is null)
        then 'pending' else 'rejected' end end,'lines',salon.visit_lines(a.id)) order by a.starts_at),'[]')
  from salon.appointments a join salon.customers c on c.id=a.customer_id
  left join salon.invoices i on i.appointment_id=a.id
  left join salon.payments p on p.invoice_id=i.id
  where case when customer is not null then c.id=customer else
    a.starts_at >= (day::timestamp at time zone 'Asia/Colombo') and
    a.starts_at < ((day+1)::timestamp at time zone 'Asia/Colombo') end
$$;

create or replace function salon.transaction_history(kind text,search text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  admin_view boolean:=salon.actor(true) is not null;
  since_time timestamptz:=salon.business_day()::timestamp at time zone 'Asia/Colombo';
  term text:='%'||trim(search)||'%';
begin
  if who is null then raise insufficient_privilege; end if;
  if kind='bills' then
    return coalesce((select jsonb_agg(salon.receipt(i.id) || case when c.id is null then '{}'::jsonb
        else jsonb_build_object('customer',c.name) end order by i.posted_at desc)
      from salon.invoices i left join salon.customers c on c.id=i.customer_id where (admin_view or (cashier_id=who and posted_at>=since_time))
      and (number::text like term or ('#FS-'||number::text) ilike term or c.name ilike term or cashier ilike term or
        exists(select from salon.transfers where invoice_id=i.id and (reference ilike term or bank_entry ilike term and admin_view)) or
        (posted_at at time zone 'Asia/Colombo')::date::text like term or
        exists(select from salon.invoice_lines where invoice_id=i.id and name ilike term))),'[]');
  elsif kind='expenses' then
    return coalesce((select jsonb_agg(salon.expense_entry(id) order by posted_at desc)
      from salon.expenses where admin_view or (actor=who and posted_at>=since_time)),'[]');
  else raise invalid_parameter_value; end if;
end $$;

create or replace function salon.posting_result(request_key uuid,operation text,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare prior uuid := salon.begin_write(salon.actor(false),request_key,operation,payload);
begin
  if prior is null then return null; end if;
  case operation
    when 'issue_invoice','replace_payment' then return salon.receipt(prior);
    when 'record_expense' then return salon.expense_entry(prior);
    else raise invalid_parameter_value;
  end case;
end $$;

create function salon.verify_transfer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(true);
  prior uuid:=salon.begin_write(who,request_key,'verify_transfer',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  report salon.transfers%rowtype;
  sale salon.invoices%rowtype;
  payment uuid;
begin
  if prior is not null then return prior; end if;
  select * into sale from salon.invoices where id=target for update;
  select * into report from salon.transfers where id=(payload->>'transfer_id')::uuid and invoice_id=target and decision is null;
  if not found or exists(select from salon.payments where invoice_id=target) then
    raise exception 'Transfer no longer pending. Refresh this bill.';
  end if;
  if payload->>'action'='verify' then
    if (payload->>'amount_cents')::bigint is distinct from sale.total_cents or report.amount_cents<>sale.total_cents
      or coalesce(payload->>'bank_entry','') !~ '[^[:space:]]' then
      raise exception 'Match the full amount and enter the bank statement transaction ID.';
    end if;
    begin
      update salon.transfers set decision='verified',bank_entry=trim(payload->>'bank_entry'),
        decided_by=who,decided_at=now() where id=report.id;
    exception when unique_violation then
      raise exception 'This bank entry has already been matched.';
    end;
    insert into salon.payments(invoice_id,transfer_id,amount_cents)
      values(target,report.id,sale.total_cents) returning id into payment;
    insert into salon.money_moves(actor,account,amount_cents,payment_id)
      values(who,'bank',sale.total_cents,payment);
  elsif payload->>'action'='reject' and coalesce(payload->>'reason','') ~ '[^[:space:]]' then
    update salon.transfers set decision='rejected',rejection=trim(payload->>'reason'),
      decided_by=who,decided_at=now() where id=report.id;
  else raise exception 'Choose a decision and provide a reason for rejection.'; end if;
  if sale.appointment_id is not null then update public.calendar_revision set revision=revision+1; end if;
  return salon.finish_write(who,request_key,'verify_transfer',payload,report.id);
end $$;

create function salon.replace_payment(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'replace_payment',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  drawer uuid:=(payload->>'session_id')::uuid;
  sale salon.invoices%rowtype;
  report salon.transfers%rowtype;
begin
  if prior is not null then return salon.receipt(prior); end if;
  select * into sale from salon.invoices where id=target for update;
  if not found or (salon.actor(true) is null and (sale.cashier_id<>who
      or (sale.posted_at at time zone 'Asia/Colombo')::date<>salon.business_day())) then
    raise insufficient_privilege;
  end if;
  select * into report from salon.transfers where invoice_id=target order by attempt desc limit 1;
  if not found or report.id is distinct from (payload->>'transfer_id')::uuid
    or report.decision is distinct from 'rejected' or exists(select from salon.payments where invoice_id=target) then
    raise exception 'Only a rejected, unpaid transfer can be replaced. Refresh this bill.';
  end if;
  perform salon.lock_drawer(drawer);
  perform salon.take_payment(target,who,sale.total_cents,drawer,payload);
  if sale.appointment_id is not null then update public.calendar_revision set revision=revision+1; end if;
  perform salon.finish_write(who,request_key,'replace_payment',payload,target);
  return salon.receipt(target);
end $$;

-- Credit selected units at the frozen prices. Payout may be recorded now or later.
create function salon.refund_sale(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(true);
  prior uuid:=salon.begin_write(who,request_key,'refund_sale',payload);
  target uuid:=(payload->>'invoice_id')::uuid;
  credit uuid:=(payload->>'credit_id')::uuid;
  source text:=payload->>'source';
  drawer uuid:=(payload->>'session_id')::uuid;
  reason_in text:=trim(payload->>'reason');
  total bigint;
  selected jsonb:=payload->'lines';
begin
  if prior is not null then return prior; end if;
  perform from salon.invoices where id=target for update;
  if not found or not exists(select from salon.payments where invoice_id=target) then
    raise exception 'Select a paid bill to credit.';
  end if;
  if source='drawer' then perform salon.lock_drawer(drawer);
  elsif source is not null and source<>'bank' then raise invalid_parameter_value; end if;
  if credit is null then
    if coalesce(reason_in,'') !~ '[^[:space:]]' or jsonb_typeof(selected) is distinct from 'array'
      or jsonb_array_length(selected) not between 1 and 200 then raise exception 'Select lines and enter a credit reason.'; end if;
    if (payload->>'credit_count')::int is distinct from (select count(*) from salon.credits where invoice_id=target) then
      raise exception 'Credits changed. Refresh this bill.';
    end if;
    select sum(l.unit_cents*x.quantity) into total
      from jsonb_to_recordset(selected) x(line_id uuid,quantity int,returned int)
      join salon.invoice_lines l on l.id=x.line_id and l.invoice_id=target
      where x.quantity>0 and x.returned between 0 and x.quantity and (x.returned=0 or l.provider is null)
        and x.quantity<=l.quantity-coalesce((select sum(quantity) from salon.credit_lines where line_id=l.id),0)
      having count(distinct x.line_id)=jsonb_array_length(selected);
    if total is null or total<=0 or total is distinct from (payload->>'amount_cents')::bigint then
      raise exception 'Check the credit amount, remaining units and sellable returns.';
    end if;
    insert into salon.credits(invoice_id,actor,reason,amount_cents) values(target,who,reason_in,total) returning id into credit;
    insert into salon.credit_lines(credit_id,line_id,quantity,returned)
      select credit,x.* from jsonb_to_recordset(selected) x(line_id uuid,quantity int,returned int);
    -- Use the same item lock order as checkout. Zero returns never change stock.
    perform from salon.catalog_items where id in (
      select l.item_id from salon.credit_lines c join salon.invoice_lines l on l.id=c.line_id
      where c.credit_id=credit and c.returned>0) order by id for update;
    insert into salon.stock_moves(item_id,kind,units,reason,actor,credit_id)
      select l.item_id,'adjustment',c.returned,reason_in,who,credit
      from salon.credit_lines c join salon.invoice_lines l on l.id=c.line_id
      where c.credit_id=credit and c.returned>0;
    update salon.catalog_items set revision=revision+1 where id in
      (select item_id from salon.stock_moves where credit_id=credit);
  else
    select amount_cents into total from salon.credits where id=credit and invoice_id=target;
    if not found or source is null or selected is not null or exists(select from salon.money_moves where credit_id=credit) then
      raise exception 'Select an unpaid credit and a payout method.';
    end if;
  end if;
  if source is not null then
    insert into salon.money_moves(actor,account,session_id,amount_cents,credit_id)
      values(who,source,case when source='drawer' then drawer end,-total,credit);
  end if;
  return salon.finish_write(who,request_key,'refund_sale',payload,credit);
end $$;

create function public.verify_transfer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.verify_transfer($1,$2)
$$;
revoke all on function public.verify_transfer(uuid,jsonb), salon.verify_transfer(uuid,jsonb) from public;
grant execute on function public.verify_transfer(uuid,jsonb), salon.verify_transfer(uuid,jsonb) to bos_runtime;

create function public.replace_payment(request_key uuid,payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select salon.replace_payment($1,$2)
$$;
revoke all on function public.replace_payment(uuid,jsonb), salon.replace_payment(uuid,jsonb) from public;
grant execute on function public.replace_payment(uuid,jsonb), salon.replace_payment(uuid,jsonb) to bos_runtime;

create function public.refund_sale(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.refund_sale($1,$2)
$$;
revoke all on function public.refund_sale(uuid,jsonb), salon.refund_sale(uuid,jsonb) from public;
grant execute on function public.refund_sale(uuid,jsonb), salon.refund_sale(uuid,jsonb) to bos_runtime;

-- drawer_close_and_deposits.sql

-- A cycle lasts from start of counting until close or an explicit return to trading.
alter table salon.drawer_sessions
  add column revision bigint not null default 0,
  add column count_cycle uuid,
  add column closed_by uuid references salon.employees;
create index drawer_closed_by on salon.drawer_sessions(closed_by);
create table salon.drawer_counts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references salon.drawer_sessions,
  cycle uuid not null,
  attempt integer not null check(attempt>0),
  actor uuid not null references salon.employees,
  submitted_at timestamptz not null default clock_timestamp(),
  expected_cents salon.lkr_cents not null,
  counted_cents salon.lkr_cents not null check(counted_cents>=0),
  explanation text check(length(explanation) between 1 and 300 and explanation ~ '[^[:space:]]'),
  unique(session_id,cycle,attempt)
);
create index count_actor on salon.drawer_counts(actor);
create table salon.deposits (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references salon.drawer_sessions,
  slip text not null check(length(slip) between 1 and 100 and slip ~ '[^[:space:]]'),
  amount_cents salon.lkr_cents not null check(amount_cents>0),
  dispatched_by uuid not null references salon.employees,
  dispatched_at timestamptz not null default now(),
  bank_entry text check(length(bank_entry) between 1 and 100 and bank_entry ~ '[^[:space:]]'),
  confirmed_by uuid references salon.employees,
  confirmed_at timestamptz,
  check(num_nonnulls(bank_entry,confirmed_by,confirmed_at) in (0,3))
);
create unique index deposit_slip on salon.deposits(upper(regexp_replace(slip,'[[:space:]]','','g')));
create index deposit_session on salon.deposits(session_id);
create index deposit_sender on salon.deposits(dispatched_by);
create index deposit_receiver on salon.deposits(confirmed_by);
create index pending_deposits on salon.deposits(dispatched_at) where confirmed_at is null;

-- The opening balance predates the first ledger movement. It is never a collection.
create table salon.bank_opening (
  singleton boolean primary key default true check(singleton),
  amount_cents salon.lkr_cents not null check(amount_cents>=0),
  actor uuid not null references salon.employees,
  recorded_at timestamptz not null default now()
);
create index bank_opening_actor on salon.bank_opening(actor);

-- One statement credit cannot settle both a customer transfer and a cash deposit,
-- even when the two confirmations run concurrently.
create table salon.bank_matches (
  entry text primary key,
  transfer_id uuid unique references salon.transfers,
  deposit_id uuid unique references salon.deposits,
  check(num_nonnulls(transfer_id,deposit_id)=1)
);
create function salon.match_statement() returns trigger language plpgsql set search_path='' as $$
begin
  insert into salon.bank_matches(entry,transfer_id,deposit_id)
    values(upper(regexp_replace(new.bank_entry,'[[:space:]]','','g')),
      case when tg_table_name='transfers' then new.id end,
      case when tg_table_name='deposits' then new.id end);
  return new;
exception when unique_violation then raise exception 'This bank entry has already been matched.';
end $$;
create trigger transfer_match after update of bank_entry on salon.transfers
  for each row when (new.bank_entry is not null) execute function salon.match_statement();
create trigger deposit_match after update of bank_entry on salon.deposits
  for each row when (new.bank_entry is not null) execute function salon.match_statement();
insert into salon.bank_matches(entry,transfer_id)
  select upper(regexp_replace(bank_entry,'[[:space:]]','','g')),id from salon.transfers where bank_entry is not null;

alter table salon.bank_matches enable row level security;
alter table salon.bank_opening enable row level security;
alter table salon.deposits enable row level security;
alter table salon.drawer_counts enable row level security;
revoke all on salon.bank_matches,salon.bank_opening,salon.deposits,salon.drawer_counts from public,bos_runtime;

alter table salon.money_moves
  add column deposit_id uuid references salon.deposits,
  add column variance_id uuid unique references salon.drawer_counts,
  drop constraint money_moves_check1,
  drop constraint money_moves_check2,
  add constraint one_origin check(num_nonnulls(payment_id,expense_id,reverses,credit_id,deposit_id,variance_id)=1),
  add constraint movement_direction check(case
    when deposit_id is not null then (account='drawer' and amount_cents<0)
      or (account='bank' and amount_cents>0) or (account='transit' and amount_cents<>0)
    when variance_id is not null then account='drawer' and amount_cents<>0
    when expense_id is not null or credit_id is not null then amount_cents<0 else amount_cents>0 end);
create unique index deposit_legs on salon.money_moves(deposit_id,account,(amount_cents>0)) where deposit_id is not null;

-- Existing checkout, refund, reversal and expense writers all take this row lock.
create or replace function salon.lock_drawer(target uuid) returns void language plpgsql set search_path='' as $$
declare d salon.drawer_sessions%rowtype;
begin
  select * into d from salon.drawer_sessions where id=target for update;
  if not found or d.closed_at is not null or d.business_date<>salon.business_day() then
    raise exception 'Open today’s drawer and refresh before posting.';
  end if;
  if d.count_cycle is not null then raise exception 'Cash count in progress. Posting is paused.'; end if;
end $$;

-- Also enforce the lock at the ledger and advance the version even for offsetting moves.
create function salon.guard_cash_move() returns trigger language plpgsql set search_path='' as $$
begin
  update salon.drawer_sessions set revision=revision+1 where id=new.session_id and closed_at is null
    and ((count_cycle is null and new.variance_id is null) or
      exists(select from salon.drawer_counts c where c.id=new.variance_id and c.session_id=new.session_id
        and c.cycle=count_cycle and new.amount_cents=c.counted_cents-c.expected_cents));
  if not found then raise exception 'Cash drawer locked or closed.'; end if;
  return new;
end $$;
create trigger guard_cash_move before insert on salon.money_moves
  for each row when (new.account='drawer') execute function salon.guard_cash_move();

create function salon.expected_cash(target uuid) returns bigint language sql stable set search_path='' as $$
  select d.opening_cents+coalesce((select sum(amount_cents) from salon.money_moves
    where session_id=d.id and variance_id is null),0)
  from salon.drawer_sessions d where d.id=target
$$;

create function salon.count_drawer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  action text:=payload->>'action';
  prior uuid:=salon.begin_write(who,request_key,'count_drawer',payload);
  d salon.drawer_sessions%rowtype;
  latest salon.drawer_counts%rowtype;
  expected bigint;
  counted bigint:=(payload->>'counted_cents')::bigint;
  note text:=nullif(trim(payload->>'explanation'),'');
  target uuid;
begin
  if prior is not null then return prior; end if;
  select * into d from salon.drawer_sessions where id=(payload->>'session_id')::uuid for update;
  if not found or d.closed_at is not null or d.revision is distinct from (payload->>'revision')::bigint then
    raise exception 'Drawer changed. Refresh and start from the latest balance.';
  end if;
  target:=d.id;
  select * into latest from salon.drawer_counts where session_id=d.id and cycle=d.count_cycle order by attempt desc limit 1;
  if action='start' and d.count_cycle is null then
    update salon.drawer_sessions set revision=revision+1,count_cycle=gen_random_uuid() where id=d.id;
  elsif action='resume' and d.count_cycle is not null then
    if latest.id is not null then perform salon.require_admin(); end if;
    update salon.drawer_sessions set revision=revision+1,count_cycle=null where id=d.id;
  elsif action='submit' and d.count_cycle is not null then
    expected:=salon.expected_cash(d.id);
    if counted is null or counted<0 then raise exception 'Enter the cash counted.'; end if;
    if latest.id is not null and counted<>expected and coalesce(note,'') !~ '[^[:space:]]' then
      raise exception 'Explain the difference after recounting.';
    end if;
    insert into salon.drawer_counts(session_id,cycle,attempt,actor,expected_cents,counted_cents,explanation)
      values(d.id,d.count_cycle,coalesce(latest.attempt,0)+1,who,expected,counted,note) returning id into target;
    update salon.drawer_sessions set revision=revision+1 where id=d.id;
  else raise exception 'Refresh the drawer before counting.'; end if;
  return salon.finish_write(who,request_key,'count_drawer',payload,target);
end $$;

create function salon.close_drawer(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'close_drawer',payload);
  d salon.drawer_sessions%rowtype;
  c salon.drawer_counts%rowtype;
  difference bigint;
begin
  if prior is not null then return prior; end if;
  -- Serialize with opening without blocking foreign-key checks on sales already in flight.
  perform from salon.accounts where code='drawer' for no key update;
  select * into d from salon.drawer_sessions where id=(payload->>'session_id')::uuid for update;
  if not found or d.closed_at is not null or d.count_cycle is null then raise exception 'No active count to close.'; end if;
  select * into c from salon.drawer_counts where session_id=d.id and cycle=d.count_cycle order by attempt desc limit 1;
  if not found or c.id is distinct from (payload->>'count_id')::uuid or c.expected_cents<>salon.expected_cash(d.id) then
    raise exception 'Count changed. Refresh before closing.';
  end if;
  difference:=c.counted_cents-c.expected_cents;
  if difference<>0 then
    if c.attempt<2 or c.explanation is null or payload->'approve_variance' is distinct from 'true'::jsonb then
      raise exception 'Recount, explain and approve the variance before closing.';
    end if;
    insert into salon.money_moves(account,session_id,amount_cents,actor,variance_id)
      values('drawer',d.id,difference,who,c.id);
  end if;
  update salon.drawer_sessions set closed_by=who,closed_at=clock_timestamp(),accepted_cents=c.counted_cents,
    revision=revision+1 where id=d.id;
  return salon.finish_write(who,request_key,'close_drawer',payload,d.id);
end $$;

create function salon.dispatch_deposit(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'dispatch_deposit',payload);
  drawer uuid:=(payload->>'session_id')::uuid;
  amount bigint:=(payload->>'amount_cents')::bigint;
  reference text:=trim(payload->>'slip');
  target uuid;
begin
  if prior is not null then return prior; end if;
  perform salon.lock_drawer(drawer);
  if amount is null or amount<=0 or amount>salon.expected_cash(drawer) or coalesce(reference,'') !~ '[^[:space:]]' then
    raise exception 'Check the slip and available drawer cash.';
  end if;
  begin
    insert into salon.deposits(session_id,amount_cents,slip,dispatched_by)
      values(drawer,amount,reference,who) returning id into target;
  exception when unique_violation then raise exception 'Deposit slip already recorded.'; end;
  insert into salon.money_moves(account,session_id,amount_cents,actor,deposit_id) values
    ('drawer',drawer,-amount,who,target),('transit',null,amount,who,target);
  return salon.finish_write(who,request_key,'dispatch_deposit',payload,target);
end $$;

create function salon.confirm_deposit(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'confirm_deposit',payload);
  d salon.deposits%rowtype;
  entry text:=trim(payload->>'bank_entry');
begin
  if prior is not null then return prior; end if;
  select * into d from salon.deposits where id=(payload->>'deposit_id')::uuid for update;
  if not found or d.confirmed_at is not null then raise exception 'Deposit no longer in transit.'; end if;
  if coalesce(entry,'') !~ '[^[:space:]]' or d.amount_cents is distinct from (payload->>'amount_cents')::bigint then
    raise exception 'Match the full deposit amount and bank transaction ID.';
  end if;
  update salon.deposits set confirmed_by=who,confirmed_at=now(),bank_entry=entry where id=d.id;
  insert into salon.money_moves(account,amount_cents,actor,deposit_id) values
    ('transit',-d.amount_cents,who,d.id),('bank',d.amount_cents,who,d.id);
  return salon.finish_write(who,request_key,'confirm_deposit',payload,d.id);
end $$;

create function salon.set_bank_opening(request_key uuid,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.require_admin();
  prior uuid:=salon.begin_write(who,request_key,'set_bank_opening',payload);
begin
  if prior is not null then return prior; end if;
  insert into salon.bank_opening(actor,amount_cents) values(who,(payload->>'amount_cents')::bigint)
    on conflict do nothing;
  if not found then raise exception 'Bank opening already recorded. Refresh the bank balance.'; end if;
  return salon.finish_write(who,request_key,'set_bank_opening',payload,request_key);
end $$;

-- Staff only see the shared till. Never expose the bank ledger or slip references here.
create function salon.drawer_summary(target uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',d.id,'business_date',d.business_date,'opened_by',e.name,
    'opened_at',d.opened_at,'opening_cents',d.opening_cents,'revision',d.revision,
    'counting',d.count_cycle is not null and d.closed_at is null,
    'closed_at',d.closed_at,'accepted_cents',d.accepted_cents,'closed_by',a.name,
    'expected_cents',salon.expected_cash(d.id),
    'count',(select jsonb_build_object('id',c.id,'actor',u.name,'attempt',c.attempt,
       'counted_cents',c.counted_cents,'explanation',c.explanation,'submitted_at',c.submitted_at)
       from salon.drawer_counts c join salon.employees u on u.id=c.actor
       where c.session_id=d.id and c.cycle=d.count_cycle order by c.attempt desc limit 1),
    'moves',(select jsonb_build_object(
       'payments',coalesce(sum(amount_cents) filter(where payment_id is not null),0),
       'expenses',coalesce(sum(amount_cents) filter(where expense_id is not null),0),
       'reversals',coalesce(sum(amount_cents) filter(where reverses is not null),0),
       'refunds',coalesce(sum(amount_cents) filter(where credit_id is not null),0),
       'deposits',coalesce(sum(amount_cents) filter(where deposit_id is not null),0))
       from salon.money_moves where session_id=d.id))
  from salon.drawer_sessions d join salon.employees e on e.id=d.opened_by
  left join salon.employees a on a.id=d.closed_by where d.id=target
$$;
create or replace function salon.drawer_status() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('opening_key',gen_random_uuid(),
    'previous_close_cents',(select accepted_cents from salon.drawer_sessions where closed_at is not null order by closed_at desc limit 1),
    'closed_today',exists(select from salon.drawer_sessions where business_date=salon.business_day() and closed_at is not null),
    'session',(select salon.drawer_summary(id) from salon.drawer_sessions where closed_at is null));
end $$;

-- Bank movements use their own posting day. Open deposits stay actionable across closes.
create function salon.cash_overview(day text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  chosen date;
  start_time timestamptz;
  end_time timestamptz;
  baseline bigint;
begin
  perform salon.require_admin();
  chosen:=coalesce(nullif(day,'')::date,(select business_date from salon.drawer_sessions where closed_at is null),salon.business_day());
  if not isfinite(chosen) or chosen>salon.business_day() then raise invalid_parameter_value; end if;
  start_time:=chosen::timestamp at time zone 'Asia/Colombo';
  end_time:=(chosen+1)::timestamp at time zone 'Asia/Colombo';
  select amount_cents into baseline from salon.bank_opening;
  return jsonb_build_object('day',chosen,'today',salon.business_day(),
    'session',(select salon.drawer_summary(id) from salon.drawer_sessions where business_date=chosen),
    'previous_close_cents',(select accepted_cents from salon.drawer_sessions where business_date<chosen and closed_at is not null
       order by business_date desc limit 1),
    'bank',(select jsonb_build_object(
      'opening',baseline+coalesce(sum(amount_cents) filter(where posted_at<start_time),0),
      'balance',baseline+coalesce(sum(amount_cents),0),
      'payments',coalesce(sum(amount_cents) filter(where posted_at>=start_time and payment_id is not null),0),
      'expenses',coalesce(sum(amount_cents) filter(where posted_at>=start_time and expense_id is not null),0),
      'reversals',coalesce(sum(amount_cents) filter(where posted_at>=start_time and reverses is not null),0),
      'refunds',coalesce(sum(amount_cents) filter(where posted_at>=start_time and credit_id is not null),0),
      'deposits',coalesce(sum(amount_cents) filter(where posted_at>=start_time and deposit_id is not null),0))
      from salon.money_moves where account='bank' and posted_at<end_time),
    'in_transit_cents',(select coalesce(sum(amount_cents),0) from salon.money_moves where account='transit'),
    'deposits',coalesce((select jsonb_agg(jsonb_build_object(
       'id',p.id,'slip',p.slip,'amount_cents',p.amount_cents,'dispatched_at',p.dispatched_at,'sender',s.name,
       'confirmed_at',p.confirmed_at,'reviewer',r.name,'bank_entry',p.bank_entry)
       order by p.confirmed_at nulls first,p.dispatched_at desc)
       from salon.deposits p join salon.employees s on s.id=p.dispatched_by left join salon.employees r on r.id=p.confirmed_by
       where p.confirmed_at is null or p.dispatched_at>=start_time and p.dispatched_at<end_time
          or p.confirmed_at>=start_time and p.confirmed_at<end_time),'[]'));
end $$;

create function public.count_drawer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.count_drawer($1,$2)
$$;
revoke all on function public.count_drawer(uuid,jsonb), salon.count_drawer(uuid,jsonb) from public;
grant execute on function public.count_drawer(uuid,jsonb), salon.count_drawer(uuid,jsonb) to bos_runtime;

create function public.close_drawer(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.close_drawer($1,$2)
$$;
revoke all on function public.close_drawer(uuid,jsonb), salon.close_drawer(uuid,jsonb) from public;
grant execute on function public.close_drawer(uuid,jsonb), salon.close_drawer(uuid,jsonb) to bos_runtime;

create function public.dispatch_deposit(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.dispatch_deposit($1,$2)
$$;
revoke all on function public.dispatch_deposit(uuid,jsonb), salon.dispatch_deposit(uuid,jsonb) from public;
grant execute on function public.dispatch_deposit(uuid,jsonb), salon.dispatch_deposit(uuid,jsonb) to bos_runtime;

create function public.confirm_deposit(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.confirm_deposit($1,$2)
$$;
revoke all on function public.confirm_deposit(uuid,jsonb), salon.confirm_deposit(uuid,jsonb) from public;
grant execute on function public.confirm_deposit(uuid,jsonb), salon.confirm_deposit(uuid,jsonb) to bos_runtime;

create function public.set_bank_opening(request_key uuid,payload jsonb) returns uuid
language sql security invoker set search_path='' as $$
  select salon.set_bank_opening($1,$2)
$$;
revoke all on function public.set_bank_opening(uuid,jsonb), salon.set_bank_opening(uuid,jsonb) from public;
grant execute on function public.set_bank_opening(uuid,jsonb), salon.set_bank_opening(uuid,jsonb) to bos_runtime;

create function public.cash_overview(day text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.cash_overview($1)
$$;
revoke all on function public.cash_overview(text), salon.cash_overview(text) from public;
grant execute on function public.cash_overview(text), salon.cash_overview(text) to bos_runtime;

-- owner_reports.sql

create index credit_posting on salon.credits(posted_at);
create index movement_posting on salon.money_moves(posted_at);
create index payment_posting on salon.payments(posted_at);

-- One snapshot for both the dashboard and its drill-downs. Range predicates
-- use absolute instants, including the first Colombo midnight only.
create function salon.owner_report(day text, monthly boolean) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  zone_name constant text := 'Asia/Colombo';
  first_day date;
  last_day date;
  trend_day date;
  lower_bound timestamptz;
  upper_bound timestamptz;
begin
  perform salon.require_admin();
  if day is null or day !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or monthly is null then
    raise invalid_parameter_value;
  end if;
  first_day := day::date;
  if monthly then
    first_day := date_trunc('month',first_day::timestamp)::date;
    last_day := least((first_day + interval '1 month')::date-1,salon.business_day());
  else
    last_day := first_day;
  end if;
  if first_day > salon.business_day() then raise invalid_parameter_value; end if;
  trend_day := case when monthly then first_day else first_day-6 end;
  lower_bound := first_day::timestamp at time zone zone_name;
  upper_bound := (last_day+1)::timestamp at time zone zone_name;

  return jsonb_build_object(
    'start',first_day,'end',last_day,'as_of',now(),
    'trend', (select jsonb_agg(jsonb_build_object('day',trend_day+n,'net',coalesce(t.net,0)) order by n)
      from generate_series(0,last_day-trend_day) n
      left join (
        select (posted_at at time zone zone_name)::date as business_date,sum(amount) net
        from (
          select posted_at,total_cents amount from salon.invoices
            where posted_at>=trend_day::timestamp at time zone zone_name and posted_at<upper_bound
          union all
          select posted_at,-amount_cents from salon.credits
            where posted_at>=trend_day::timestamp at time zone zone_name and posted_at<upper_bound
        ) events group by 1
      ) t on t.business_date=trend_day+n),
    -- Include earlier bills still outstanding. A later verification or
    -- replacement must not change the reference or status at this cutoff.
    'bills',coalesce((select jsonb_agg(b order by b.number desc) from (
      select i.id,i.number,i.cashier,coalesce(c.name,'Walk-in') customer,
        (i.posted_at at time zone zone_name)::date issued,i.total_cents amount,
        case when p.id is not null then case when p.transfer_id is null then 'Cash' else 'Verified' end
             when t.decided_at<upper_bound and t.decision='rejected' then 'Rejected'
             when t.reference is not null then 'Pending' else 'Unpaid' end status,
        t.reference
      from salon.invoices i left join salon.customers c on c.id=i.customer_id
      left join salon.payments p on p.invoice_id=i.id and p.posted_at<upper_bound
      left join lateral (
        select reference,decided_at,decision from salon.transfers
        where invoice_id=i.id and created_at<upper_bound order by attempt desc limit 1
      ) t on true
      where i.posted_at<upper_bound and (i.posted_at>=lower_bound or p.id is null)
    ) b),'[]'),
    'lines',coalesce((select jsonb_agg(x order by x.posted desc,x.number desc,x.position) from (
      select i.id,i.number,i.cashier,l.position,l.name,it.category,l.provider,l.provider_name,
        l.unit_cents price,l.list_cents list,l.reason,v.quantity,v.credit,
        (v.posted_at at time zone zone_name)::date posted
      from (
        select l.id,l.quantity,i.posted_at,false credit
        from salon.invoices i join salon.invoice_lines l on l.invoice_id=i.id
        where i.posted_at>=lower_bound and i.posted_at<upper_bound
        union all
        select cl.line_id,-cl.quantity,c.posted_at,true
        from salon.credits c join salon.credit_lines cl on cl.credit_id=c.id
        where c.posted_at>=lower_bound and c.posted_at<upper_bound
      ) v join salon.invoice_lines l on l.id=v.id join salon.invoices i on i.id=l.invoice_id
      join salon.catalog_items it on it.id=l.item_id
    ) x),'[]'),
    -- Receipts belong to the payment date. Payouts may be posted long
    -- after the credit. Keep each movement separate from the line items.
    'moves',coalesce((select jsonb_agg(x order by x.posted desc,x.id) from (
      select m.id,(coalesce(p.posted_at,m.posted_at) at time zone zone_name)::date posted,
        m.amount_cents amount,m.account,e.name actor,i.id bill,i.number,i.cashier,
        coalesce(t.bank_entry,case when d.confirmed_at<upper_bound then d.bank_entry end) statement,
        coalesce(t.reference,d.slip) reference,ex.id expense,ec.name category,
        staff.name recorded_by,ex.evidence is not null attached,
        case when m.payment_id is not null then 'Payment' when m.credit_id is not null then 'Refund'
          when m.expense_id is not null then 'Expense' when m.reverses is not null then 'Reversal'
          when m.variance_id is not null then 'Variance' else 'Deposit' end kind
      from salon.money_moves m join salon.employees e on e.id=m.actor
      left join salon.payments p on p.id=m.payment_id
      left join salon.transfers t on t.id=p.transfer_id
      left join salon.credits cr on cr.id=m.credit_id
      left join salon.invoices i on i.id=coalesce(p.invoice_id,cr.invoice_id)
      left join salon.money_moves original on original.id=m.reverses
      left join salon.expenses ex on ex.id=coalesce(m.expense_id,original.expense_id)
      left join salon.employees staff on staff.id=ex.actor
      left join salon.expense_categories ec on ec.id=ex.category_id
      left join salon.deposits d on d.id=m.deposit_id
      where m.account<>'transit' and (
        (m.payment_id is null and m.posted_at>=lower_bound and m.posted_at<upper_bound)
        or (p.posted_at>=lower_bound and p.posted_at<upper_bound))
    ) x),'[]'),
    'prior_spend',(select coalesce(-sum(amount_cents),0) from salon.money_moves
      where monthly and (expense_id is not null or reverses is not null)
      and posted_at>=(first_day-interval '1 month') at time zone zone_name and posted_at<lower_bound),
    'drawers',coalesce((select jsonb_agg(salon.drawer_summary(id) order by business_date)
      from salon.drawer_sessions where business_date between first_day and last_day),'[]'),
    'bank_opening',(select amount_cents from salon.bank_opening)+
      (select coalesce(sum(amount_cents),0) from salon.money_moves where account='bank' and posted_at<lower_bound),
    'transit',coalesce((select jsonb_agg(x order by x.sent) from (
      select slip,amount_cents amount,(dispatched_at at time zone zone_name)::date sent
      from salon.deposits where dispatched_at<upper_bound and (confirmed_at is null or confirmed_at>=upper_bound)
    ) x),'[]'),
    'visits',coalesce((select jsonb_agg(x order by x.starts_at) from (
      select a.id,a.starts_at,a.status,c.name customer,
        jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'service',it.name) order by s.during) team
      from salon.appointments a join salon.customers c on a.customer_id=c.id
      join salon.appointment_slots s on s.appointment_id=a.id
      join salon.employees e on e.id=s.employee_id join salon.catalog_items it on it.id=s.item_id
      where a.starts_at>=lower_bound and a.starts_at<upper_bound
      group by a.id,c.name
    ) x),'[]'),
    'products',coalesce((select jsonb_agg(x order by x.code) from (
      select it.code,it.name,it.low_stock,
        coalesce(sum(m.units) filter(where m.posted_at<lower_bound or m.kind='opening'),0) opening,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='receipt'),0) received,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.credit_id is not null),0) returned,
        coalesce(sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='adjustment' and m.credit_id is null),0) adjusted,
        coalesce(-sum(m.units) filter(where m.posted_at>=lower_bound and m.kind='sale'),0) sold,
        sum(m.units) closing
      from salon.catalog_items it join salon.stock_moves m on m.item_id=it.id
      where it.kind='product' and m.posted_at<upper_bound group by it.id
    ) x),'[]')
  );
end $$;

create function public.owner_report(day text,monthly boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  select salon.owner_report($1,$2)
$$;
revoke all on function public.owner_report(text,boolean),salon.owner_report(text,boolean) from public;
grant execute on function public.owner_report(text,boolean),salon.owner_report(text,boolean) to bos_runtime;

-- staff_price_adjustments.sql

-- Installed staff apps still read both fields before showing payment controls.
-- Return the largest safe JS integer for those clients. New invoices have no threshold.
create or replace function salon.checkout_settings() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if salon.actor(false) is null then raise insufficient_privilege; end if;
  return jsonb_build_object('today',salon.business_day(),'transfers_enabled',true,
    'limit_cents',9007199254740991,
    'categories',coalesce((select jsonb_agg(to_jsonb(c) order by name) from salon.expense_categories c),'[]'));
end $$;

create or replace function salon.price_queue() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=salon.actor(false);
begin
  if who is null then raise insufficient_privilege; end if;
  return '[]'::jsonb;
end $$;

-- Retain historical requests and their links to issued invoices.
-- New checkouts validate current catalog prices and adjustment reasons in salon.quote.
create or replace function salon.issue_invoice(request_key uuid,payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=salon.actor(false);
  prior uuid:=salon.begin_write(who,request_key,'issue_invoice',payload);
  bill jsonb:=payload->'bill';
  customer uuid:=(bill->>'customer_id')::uuid;
  visit_id uuid:=(bill->>'appointment_id')::uuid;
  v salon.appointments%rowtype;
  target uuid:=(bill->>'version')::uuid;
  preview jsonb;
  total bigint;
  services jsonb;
begin
  if prior is not null then return salon.receipt(prior); end if;
  if visit_id is not null or bill->>'bill_id' is not null then
    select * into v from salon.appointments where id=visit_id for update;
    if not found or v.status<>'completed' or v.bill_id is null
      or v.bill_id is distinct from (bill->>'bill_id')::uuid or v.customer_id is distinct from customer then
      raise exception 'Open the completed visit from the calendar.';
    end if;
    if exists(select from salon.invoices where appointment_id=v.id) then
      raise exception 'This visit has already been billed. Check payment status first.';
    end if;
  elsif customer is not null and not exists(select from salon.customers where id=customer) then
    raise exception 'Select an existing customer.';
  end if;
  preview:=salon.quote(bill);
  total:=(preview->>'total_cents')::bigint;
  insert into salon.invoices(id,cashier_id,cashier,total_cents)
    select target,who,name,total from salon.employees where id=who;
  insert into salon.invoice_lines(invoice_id,position,item_id,name,quantity,list_cents,unit_cents,reason,provider,provider_name)
    select target,n,(l->>'item_id')::uuid,l->>'name',(l->>'quantity')::int,
      (l->>'list_cents')::bigint,(l->>'unit_cents')::bigint,l->>'reason',(l->>'provider')::uuid,l->>'provider_name'
    from jsonb_array_elements(preview->'lines') with ordinality x(l,n);
  insert into salon.stock_moves(item_id,kind,units,actor,line_id)
    select item_id,'sale',-quantity,who,id from salon.invoice_lines where invoice_id=target and provider is null;
  update salon.catalog_items set revision=revision+1 where id in
    (select item_id from salon.invoice_lines where invoice_id=target and provider is null);
  if visit_id is not null then
    select jsonb_agg(jsonb_build_array(item_id,provider) order by position) into services
      from salon.invoice_lines where invoice_id=target and provider is not null;
    if services is distinct from (select jsonb_agg(jsonb_build_array(item_id,employee_id) order by lower(during))
        from salon.appointment_slots where appointment_id=visit_id and active) then
      raise exception 'Keep all booked services and their assigned performers.';
    end if;
    update public.calendar_revision set revision=revision+1;
  end if;
  if customer is not null then
    update salon.invoices set customer_id=customer,appointment_id=visit_id where id=target;
  end if;
  perform salon.take_payment(target,who,total,(bill->>'session_id')::uuid,payload);
  perform salon.finish_write(who,request_key,'issue_invoice',payload,target);
  return salon.receipt(target);
end $$;

create or replace function salon.checkout_action(request_key uuid,action text,payload jsonb) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := salon.require_admin();
  prior uuid := salon.begin_write(who,request_key,action,payload);
  target uuid := (payload->>'id')::uuid;
  original salon.money_moves%rowtype;
  drawer uuid;
  reason text := nullif(trim(payload->>'reason'),'');
begin
  if prior is not null then return prior; end if;
  case action
    when 'add_category' then
      insert into salon.expense_categories(name) values(trim(payload->>'name')) returning id into target;
    when 'toggle_category' then
      update salon.expense_categories set active=(payload->>'active')::boolean where id=target;
      if not found then raise invalid_parameter_value; end if;
    when 'review_expense' then
      update salon.expenses set reviewed_by=who where id=target and reviewed_by is null and reversal_reason is null;
      if not found then raise invalid_parameter_value; end if;
    when 'reverse_expense' then
      if reason is null then raise invalid_parameter_value; end if;
      select * into original from salon.money_moves where expense_id=target;
      if not found then raise invalid_parameter_value; end if;
      if original.account='drawer' then
        select id into drawer from salon.drawer_sessions where closed_at is null;
        perform salon.lock_drawer(drawer);
      end if;
      update salon.expenses set reversal_reason=reason where id=target and reversal_reason is null;
      if not found then raise exception 'Expense already reversed.'; end if;
      insert into salon.money_moves(actor,account,session_id,amount_cents,reverses)
        values(who,original.account,drawer,-original.amount_cents,original.id);
    else raise invalid_parameter_value;
  end case;
  return salon.finish_write(who,request_key,action,payload,target);
end $$;

drop function public.request_price(uuid,jsonb);
drop function salon.request_price(uuid,jsonb);

-- index_audit_events_by_time.sql
-- Support time-range lookups across the salon audit log.
create index audit_events_occurred_at_idx on salon.audit_events using btree (occurred_at);

-- index_stock_moves_by_time.sql
-- Support time-range queries across all inventory items.
create index stock_moves_posted_at_idx on salon.stock_moves using btree (posted_at);
