-- When a manual account was archived, so net worth history counts it up to that day instead of
-- leaving it out entirely (also before it was archived).
--
-- archived_at is set by a trigger when `archived` turns on and cleared when it turns off, so the
-- browser only flips `archived`. The net worth chart (balanceSeries in
-- app/lib/core/investments.ts) counts an archived account's snapshots through the day it was
-- archived (in the browser's time zone) and drops it from the next snapshot day on.

alter table public.manual_accounts add column if not exists archived_at timestamptz;

-- Accounts archived before this migration: the sync stops writing their daily snapshot once
-- archived, so the last snapshot's day is when they were archived (noon UTC keeps the same
-- calendar day in US time zones). Without any snapshot, the last change to the row.
update public.manual_accounts m
set archived_at = coalesce(
  (select (max(s.date) + time '12:00') at time zone 'UTC' from public.balance_snapshots s where s.manual_account_id = m.id),
  m.updated_at)
where m.archived and m.archived_at is null;

create or replace function public.manual_accounts_archived_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.archived then
    new.archived_at := null;
  elsif tg_op = 'INSERT' then
    new.archived_at := coalesce(new.archived_at, now());
  elsif not old.archived and new.archived_at is not distinct from old.archived_at then
    new.archived_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.manual_accounts_archived_at() from public, anon, authenticated;

create trigger manual_accounts_set_archived_at before insert or update of archived on public.manual_accounts
  for each row execute function public.manual_accounts_archived_at();
