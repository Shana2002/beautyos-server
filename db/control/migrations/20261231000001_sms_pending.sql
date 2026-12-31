-- The operator directory only needs to know which salons are awaiting review.
alter table public.registry add column sms_pending boolean;
