-- One subscription per website-created salon. Operator-created salons have no row.
create table public.web_subscriptions (
  shop text primary key references public.registry,
  job uuid unique not null references public.jobs,
  request_hash text unique not null,
  details jsonb not null,
  plan text not null check (plan in ('monthly','annual')),
  amount_cents integer not null check (amount_cents > 0),
  payment_mode text not null default 'demo' check (payment_mode = 'demo'),
  accepted_at timestamptz not null default clock_timestamp(),
  trial_started_at timestamptz,
  resend_key uuid,
  resend_requested_at timestamptz,
  resend_sent_at timestamptz
);
create index web_signup_time on public.web_subscriptions(accepted_at);
grant select, insert on public.web_subscriptions to bos_control_api;
grant update(trial_started_at,resend_key,resend_requested_at,resend_sent_at) on public.web_subscriptions to bos_control_api;

-- A submission doubles as the worker's durable notification queue.
create table public.web_enquiries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('contact','affiliate')),
  request_hash text not null unique,
  details jsonb not null,
  submitted_at timestamptz not null default clock_timestamp(),
  next_try timestamptz default now(),
  attempts integer not null default 0,
  delivered_at timestamptz
);
create index web_enquiries_pending on public.web_enquiries(next_try) where delivered_at is null;
grant select, insert on public.web_enquiries to bos_control_api;
