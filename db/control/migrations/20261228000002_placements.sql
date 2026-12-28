create table public.placements(
 handle text primary key, environment text not null, host text not null, action text not null,
 installation text unique not null, shop text unique not null, owner_email text not null, approved_job uuid,
 expires timestamptz not null default now()+interval '1 day'
);
grant select on public.placements to bos_control_api;

alter table public.jobs add column invitation_sent timestamptz;
-- The API can release only untouched reservations. Active hosts remain immutable.
create function public.retire_reservation(job_id uuid) returns boolean
language sql security definer set search_path=pg_catalog as $$
  update public.registry r set status='deleted',slug='retired-'||installation,
    host=installation||'.invalid',epoch=epoch+1
  where r.status='incomplete' and exists (
    select from public.jobs j where j.shop=r.id and j.id=job_id
    and j.step='cancelled' and cardinality(j.done)=0
  ) returning true;
$$;
revoke all on function public.retire_reservation(uuid) from public;
grant execute on function public.retire_reservation(uuid) to bos_control_api;
