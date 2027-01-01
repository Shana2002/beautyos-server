-- Only the singleton login row holds credentials. Exchange and session rows remain temporary.
alter table public.operators add column login_email text;
