-- Transfers between the household's own accounts (Plaid Phase 3).
--
-- A card payment or a move of money shows up twice: money out of one account ("PAYMENT TO CHASE
-- CARD" on checking) and money in on another (the card's "AUTOPAY PAYMENT - THANK YOU"). After
-- each transactions sync the server pairs them by amount and date (app/lib/core/transfers.ts,
-- db/transfers.ts) and links both rows to each other here. Cash flow never counts a linked
-- transaction as income or spending, whatever its category.
--
-- transfer_transaction_id: the other side of the pair (both rows point at each other). Deleting
--   one side (Plaid removed it) clears the other's link, so it can be matched again.
-- transfer_dismissed: a person unlinked the pair in the transaction drawer; the sync never links
--   that row again.

alter table public.transactions
  add column if not exists transfer_transaction_id bigint,
  add column if not exists transfer_dismissed boolean not null default false;

alter table public.transactions
  add constraint transactions_transfer_fkey foreign key (household_id, transfer_transaction_id)
    references public.transactions(household_id, id) on delete set null (transfer_transaction_id),
  add constraint transactions_transfer_not_self check (transfer_transaction_id is distinct from id);

-- Each transaction is linked to at most one other.
create unique index if not exists idx_transactions_transfer on public.transactions(transfer_transaction_id)
  where transfer_transaction_id is not null;

-- The browser unlinks a pair (clears both links and marks them dismissed in one update).
grant update (transfer_transaction_id, transfer_dismissed) on public.transactions to authenticated;

-- Links pairs found by the matcher: p_pairs is a JSON array of [money-out id, money-in id].
-- Each pair is linked only if both rows are in the household, on different accounts, opposite
-- amounts, and still unlinked and not dismissed (another sync may have linked one meanwhile).
-- Returns how many pairs were linked. Server only (service role).
create or replace function public.cardfolio_link_transfers(p_household uuid, p_pairs jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pair jsonb;
  v_out bigint;
  v_in bigint;
  v_free integer;
  v_accounts integer;
  v_sum bigint;
  v_linked integer := 0;
begin
  for v_pair in select value from jsonb_array_elements(coalesce(p_pairs, '[]'::jsonb)) loop
    v_out := (v_pair->>0)::bigint;
    v_in := (v_pair->>1)::bigint;
    if v_out is null or v_in is null or v_out = v_in then continue; end if;
    perform 1 from public.transactions
      where household_id = p_household and id in (v_out, v_in)
      order by id for update;
    select count(*), count(distinct plaid_account_id), coalesce(sum(amount_cents), 0)
      into v_free, v_accounts, v_sum
      from public.transactions
      where household_id = p_household and id in (v_out, v_in)
        and transfer_transaction_id is null and not transfer_dismissed;
    if v_free <> 2 or v_accounts <> 2 or v_sum <> 0 then continue; end if;
    begin
      update public.transactions
        set transfer_transaction_id = case when id = v_out then v_in else v_out end
        where household_id = p_household and id in (v_out, v_in);
      v_linked := v_linked + 1;
    exception when unique_violation then
      -- Some other row already points at one of them: leave this pair alone.
      null;
    end;
  end loop;
  return v_linked;
end;
$$;

revoke all on function public.cardfolio_link_transfers(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.cardfolio_link_transfers(uuid, jsonb) to service_role;
