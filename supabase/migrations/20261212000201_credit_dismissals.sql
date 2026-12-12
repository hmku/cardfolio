-- Dismissed and accepted credit suggestions, and dismissed "credit hasn't posted" checks, shared
-- by the household (until now each browser kept its own list in localStorage, so Sophia still
-- saw suggestions Harrison had dismissed). `key` is the app's suggestionKey
-- ("<transaction id>:<credit id>") or confirmationKey ("<credit id>:<card id>:<period>"), see
-- app/lib/core/card-plaid.ts. Undo deletes the row.
create table public.credit_dismissals (
  household_id uuid not null references public.households(id) on delete cascade,
  key text not null check (length(key) between 1 and 200),
  created_by text,
  created_at timestamptz not null default now(),
  primary key (household_id, key)
);

create index idx_credit_dismissals_created on public.credit_dismissals(household_id, created_at);

alter table public.credit_dismissals enable row level security;
create policy "members manage credit_dismissals" on public.credit_dismissals for all
  using (public.is_cardfolio_member(household_id)) with check (public.is_cardfolio_member(household_id));

-- New tables get no browser privileges by default (20261103000101): the browser reads the list,
-- adds keys (insert ... on conflict do nothing) and deletes them on Undo. No updates.
grant select, insert, delete on public.credit_dismissals to authenticated;
grant select, insert, update, delete on public.credit_dismissals to service_role;

-- Live updates: a dismissal on one member's phone hides the item on the other's.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.credit_dismissals;
  end if;
end;
$$;
