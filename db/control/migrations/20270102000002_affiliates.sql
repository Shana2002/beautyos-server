-- A public application grants no access until a private review.
create table public.affiliate_reviews (
  application uuid primary key references public.web_enquiries,
  email text not null,
  decision text not null check (decision in ('approved','declined')),
  code text unique,
  reviewed_at timestamptz not null default now(),
  check ((decision='approved') = (code is not null))
);
create unique index affiliate_email on public.affiliate_reviews(email) where decision='approved';
grant select, insert on public.affiliate_reviews to bos_control_api;

-- The mail worker erases the sealed token on delivery. Exchanging the digest
-- consumes the link and stores only the hash of a new browser credential.
create table public.affiliate_logins (
  id uuid primary key default gen_random_uuid(),
  affiliate uuid not null references public.affiliate_reviews,
  request_hash text unique not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '15 minutes',
  digest text unique not null,
  envelope text,
  next_try timestamptz default now(),
  attempts integer not null default 0,
  sent_at timestamptz,
  used_at timestamptz,
  session_hash text unique,
  session_expires timestamptz
);
create index affiliate_login_queue on public.affiliate_logins(next_try) where envelope is not null;
create index affiliate_login_history on public.affiliate_logins(affiliate,created_at);
grant select, insert, update(used_at,session_hash,session_expires) on public.affiliate_logins to bos_control_api;

-- Registration and referral attribution commit together and cannot be reassigned.
alter table public.web_subscriptions
  add column affiliate_code text references public.affiliate_reviews(code),
  add column referral_id uuid unique default gen_random_uuid() not null;
create index web_affiliate on public.web_subscriptions(affiliate_code) where affiliate_code is not null;

-- Only confirmed subscription receipts belong here. Trial events, demo checkout
-- and the salon's own sales or SMS bills have no path into this ledger.
create table public.subscription_payments (
  id uuid primary key default gen_random_uuid(),
  shop text not null references public.web_subscriptions,
  reference text unique not null,
  cycle integer not null check (cycle > 0),
  unique(shop,cycle),
  recorded_at timestamptz not null default now(),
  starts_at timestamptz not null,
  ends_at timestamptz not null check (ends_at > starts_at),
  amount_cents integer not null check (amount_cents > 0),
  rate_bps integer not null check (rate_bps between 0 and 10000),
  commission_cents integer generated always as
    ((amount_cents::bigint * rate_bps + 5000) / 10000) stored,
  payout_reference text,
  paid_out_at timestamptz,
  check ((payout_reference is null) = (paid_out_at is null)),
  check (paid_out_at is null or rate_bps > 0)
);
grant select, insert, update(payout_reference,paid_out_at) on public.subscription_payments to bos_control_api;

-- The operator, affiliate dashboard, salon API and worker must agree about access.
create view public.web_subscription_status as
select w.*,w.trial_started_at + interval '168 hours' as trial_ends_at,
  p.ends_at as paid_until, coalesce(p.cycle,0) as payments,
  case when w.trial_started_at is null then 'pending'
       when p.ends_at > now() then 'paid'
       when w.trial_started_at + interval '168 hours' > now() then 'trial'
       else 'expired' end as subscription_state
from public.web_subscriptions w left join lateral (
  select cycle,ends_at from public.subscription_payments
  where shop=w.shop order by cycle desc limit 1
) p on true;
grant select on public.web_subscription_status to bos_control_api;
