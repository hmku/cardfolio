-- Disconnecting a bank login keeps its history.
--
-- Before this, DELETE /api/plaid/items deleted the plaid_items row and, by cascade, its
-- accounts, transactions, holdings, investment transactions and balance snapshots. Now the
-- server removes the login at Plaid and calls cardfolio_disconnect_plaid_item, which:
--   * marks the login removed (plaid_items.removed_at) and forgets its access token and cursor,
--     so it's never synced again and doesn't count as an existing login when connected again;
--   * marks its accounts disconnected (plaid_accounts.disconnected_at) and clears their live
--     balances and card due details (unknown from now on), keeping transactions, investment
--     transactions, card links and owners;
--   * deletes their holdings (current positions, so they leave the Investments total);
--   * writes a zero balance snapshot for the day, so net worth history keeps everything before
--     the disconnect and stops counting the accounts from then on.
-- Connecting the same login again hands the disconnected accounts to the new login (see
-- adoptDisconnectedAccounts in app/api/plaid/items/route.ts).
--
-- Safe to run again: columns and constraints are added only when missing, and the view and
-- function are replaced. No data is changed.

alter table public.plaid_items
  add column if not exists removed_at timestamptz;
alter table public.plaid_items
  alter column access_token_encrypted drop not null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'plaid_items_token_until_removed' and conrelid = 'public.plaid_items'::regclass) then
    alter table public.plaid_items
      add constraint plaid_items_token_until_removed check (removed_at is not null or access_token_encrypted is not null);
  end if;
end;
$$;

alter table public.plaid_accounts
  add column if not exists disconnected_at timestamptz;

-- Logins the syncs and the connect check look at.
create index if not exists idx_plaid_items_household_live on public.plaid_items(household_id) where removed_at is null;

-- The token-free view of each login now says when it was disconnected (removed_at, last column:
-- create or replace view can only add columns at the end). Removed logins stay in it so their
-- kept accounts still show their bank's name. Its grants (select for authenticated and
-- service_role, from 20261102000002) are kept by create or replace.
create or replace view public.plaid_item_status with (security_barrier = true) as
  select i.id, i.household_id, i.institution_name, i.status, i.error_code, i.consent_expires_at,
         i.last_synced_at, i.transactions_status, i.synced_products, i.created_at, i.person_id,
         i.removed_at
  from public.plaid_items i
  where public.is_cardfolio_member(i.household_id)
    and (
      public.cardfolio_can_see_investments(i.household_id)
      or not exists (select 1 from public.plaid_accounts a where a.item_id = i.id and a.type = 'investment')
      or exists (select 1 from public.plaid_accounts a where a.item_id = i.id and a.type is distinct from 'investment')
    );

-- Called by the server (service role) after /item/remove. Returns the number of accounts kept.
create or replace function public.cardfolio_disconnect_plaid_item(p_household uuid, p_item bigint, p_today date)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_accounts integer;
begin
  update public.plaid_items set
    removed_at = now(),
    access_token_encrypted = null,
    transactions_cursor = null,
    sync_started_at = null,
    ignored_accounts = '{}',
    -- A removed login has nothing to reconnect.
    status = 'ok',
    error_code = null,
    updated_at = now()
  where household_id = p_household and id = p_item and removed_at is null;
  if not found then raise exception 'That bank connection wasn''t found.'; end if;

  update public.plaid_accounts set
    disconnected_at = now(),
    current_balance_cents = null,
    available_balance_cents = null,
    credit_limit_cents = null,
    minimum_payment_cents = null,
    next_payment_due_date = null,
    is_overdue = null
  where household_id = p_household and item_id = p_item;
  get diagnostics v_accounts = row_count;

  delete from public.holdings h
  using public.plaid_accounts a
  where a.household_id = p_household and a.item_id = p_item and h.plaid_account_id = a.id;

  -- Only accounts that have history: the zero ends it on p_today.
  insert into public.balance_snapshots (household_id, date, plaid_account_id, manual_account_id, balance_cents, currency)
  select a.household_id, p_today, a.id, null, 0, a.currency
  from public.plaid_accounts a
  where a.household_id = p_household and a.item_id = p_item
    and exists (select 1 from public.balance_snapshots s where s.plaid_account_id = a.id)
  on conflict on constraint balance_snapshots_account_day_key do update set balance_cents = 0;

  return v_accounts;
end;
$$;

revoke all on function public.cardfolio_disconnect_plaid_item(uuid, bigint, date) from public, anon, authenticated;
grant execute on function public.cardfolio_disconnect_plaid_item(uuid, bigint, date) to service_role;
