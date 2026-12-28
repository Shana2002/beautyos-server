revoke create on schema public from public;
alter default privileges revoke execute on functions from public;
create schema identity;
create schema salon;
create schema files;
create table identity.installation (
 singleton boolean primary key default true check(singleton), environment text not null,
 shop_id text not null, installation_id text not null, created_at timestamptz not null default now()
);
create table identity.users (
 id uuid primary key default gen_random_uuid(), email text unique not null,
 invited_at timestamptz, email_confirmed_at timestamptz,
 password_hash text, totp text, last_counter bigint
);
create table identity.sessions (
 id uuid primary key default gen_random_uuid(), user_id uuid references identity.users not null, not_after timestamptz,
 verified boolean not null default false, digest text unique, refresh_digest text unique,
 expires timestamptz, epoch integer not null default 0, purpose text, pending_factor text
);
create index sessions_user on identity.sessions(user_id);
create table identity.links (
 digest text primary key, email text not null, purpose text not null check(purpose in ('invite','recovery')),
 expires timestamptz not null, issued timestamptz not null default now(), used boolean not null default false
);
create table identity.outbox (
 id uuid primary key default gen_random_uuid(), dedup text unique not null, recipient text not null,
 envelope text not null, delivered_at timestamptz, attempts integer not null default 0, next_try timestamptz default now()
);
create table identity.events(at timestamptz default now(),actor uuid,action text not null,subject uuid);
create function identity.context() returns jsonb language sql stable set search_path='' as $$
 select nullif(current_setting('beautyos.claims',true),'')::jsonb
$$;
create function identity.uid() returns uuid language sql stable set search_path='' as $$
 select (identity.context()->>'sub')::uuid
$$;
create table files.buckets(id text primary key,name text,public boolean);
create table files.objects(bucket_id text references files.buckets, name text not null, digest text, mime text, uploaded timestamptz default now(),primary key(bucket_id,name));
alter table files.objects enable row level security;
grant usage on schema identity,files to bos_runtime;
grant select on identity.installation to bos_runtime;
grant select,insert,update on identity.users,identity.links to bos_runtime;
grant select,insert,update,delete on identity.sessions to bos_runtime;
grant insert on identity.events,identity.outbox to bos_runtime;
grant select,insert on files.objects to bos_runtime;
grant execute on function identity.context(),identity.uid() to bos_runtime;
