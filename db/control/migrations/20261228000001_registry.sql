revoke create on schema public from public;
create table registry (
 id text primary key, installation text unique not null, environment text not null,
 slug text unique not null, host text unique not null, code text unique not null, name text not null,
 region text not null, status text not null check(status in ('active','incomplete','disabled','suspended','deleted')),
 secret_ref text unique not null, dbname text unique not null, revision int default 1 not null, epoch int default 0 not null,
 branding jsonb not null default '{"logoUrl":null,"accentColor":"#765432","receiptFooter":""}',
 version text, last_release text, created timestamptz default clock_timestamp()
);
create table jobs (
 id uuid primary key, shop text references registry not null, request jsonb not null, step text not null default 'reserved',
 done text[] not null default '{}', failure text, updated timestamptz default now()
);
create table operators(digest text primary key, kind text not null, expires timestamptz not null);
create table audit(at timestamptz default now(), action text not null, shop text, subject text);
create table releases(id uuid primary key, started timestamptz default now(), report jsonb not null);
create table release_queue(id uuid primary key, action text, revision text, created timestamptz default now(), finished timestamptz, outcome text);
create unique index one_release on release_queue((true)) where finished is null;
create table cursors(component text primary key, sha text not null, verified timestamptz default now());
create table backups(shop text, manifest text, verified timestamptz, primary key(shop,manifest));
create table worker_status(name text primary key, heartbeat timestamptz, sha text);
grant select on registry,jobs,releases,release_queue,cursors,worker_status to bos_control_api;
grant insert on registry,jobs,audit,release_queue to bos_control_api;
grant update(name,branding,revision,epoch,status,code) on registry to bos_control_api;
grant update(step,failure,updated) on jobs to bos_control_api;
grant select,insert,delete on operators to bos_control_api;
