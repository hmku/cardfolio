-- Editing a card (updateAccount in app/lib/data.ts) as one transaction, like the other
-- cardfolio_* writes in 20260930000001_agent_api.sql. Before this, a card moved to another
-- cardholder was saved in up to five browser requests; one failing halfway (a number clash, a
-- dropped connection) left the card with cleared or half-renumbered products.
--
-- Security invoker: row-level security still applies, so a caller who isn't a member of
-- p_household finds no card and gets an error. Safe to run again (create or replace).

create or replace function public.cardfolio_update_account(
  p_household uuid,
  p_account bigint,
  -- The accounts columns, as cardfolio_add_card takes them (person_id, applied_on, approved_on,
  -- opened_via, status, closed_on, bonus_amount, bonus_unit, bonus_spend_cents, bonus_months,
  -- bonus_earned, note).
  p_values jsonb,
  -- The product being corrected (the card's current account_products row).
  p_holding bigint,
  p_product bigint,
  -- A typed card number, or null for the next free one (approved cards only).
  p_number integer,
  p_annual_fee_cents integer,
  p_last4 text,
  -- When the card was approved (or applied for, while pending): its first product starts then.
  p_started_on date
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_old public.accounts;
  v_current public.account_products;
  v_person bigint := (p_values->>'person_id')::bigint;
  v_status text := coalesce(p_values->>'status', 'pending');
  v_person_changed boolean;
  v_approved boolean := v_status in ('open', 'closed');
  v_number integer := p_number;
  v_renumber bigint[];
  v_holding bigint;
  v_first public.account_products;
begin
  select * into v_old from public.accounts where household_id = p_household and id = p_account for update;
  if not found then raise exception 'That card wasn''t found.'; end if;
  select * into v_current from public.account_products
    where household_id = p_household and account_id = p_account and id = p_holding
    for update;
  if not found then raise exception 'That card''s product wasn''t found.'; end if;
  if p_product is null then raise exception 'Choose a card type.'; end if;
  if v_person is null then raise exception 'Choose a cardholder.'; end if;
  v_person_changed := v_old.person_id <> v_person;

  if v_person_changed then
    -- Moving the card to another cardholder: its other numbered products get that person's next
    -- free numbers. Clear the numbers first so they can't clash with the new cardholder's.
    v_renumber := array(
      select id from public.account_products
      where household_id = p_household and account_id = p_account and id <> p_holding and number is not null
      order by started_on, id
    );
    update public.account_products set number = null where household_id = p_household and account_id = p_account;
  end if;

  -- account_products.person_id follows accounts.person_id (on update cascade).
  update public.accounts set
    person_id = v_person,
    applied_on = (p_values->>'applied_on')::date,
    approved_on = (p_values->>'approved_on')::date,
    opened_via = coalesce(p_values->>'opened_via', 'applied'),
    status = v_status,
    closed_on = (p_values->>'closed_on')::date,
    bonus_amount = (p_values->>'bonus_amount')::integer,
    bonus_unit = p_values->>'bonus_unit',
    bonus_spend_cents = (p_values->>'bonus_spend_cents')::integer,
    bonus_months = (p_values->>'bonus_months')::integer,
    bonus_earned = coalesce((p_values->>'bonus_earned')::boolean, false),
    note = p_values->>'note'
  where household_id = p_household and id = p_account;

  if v_person_changed then
    foreach v_holding in array coalesce(v_renumber, '{}') loop
      update public.account_products
        set number = public.cardfolio_next_number(p_household, v_person, product_id)
        where id = v_holding;
    end loop;
  end if;

  -- A corrected card type or cardholder gets the next free number unless one was typed in.
  if v_approved and (v_number is null or ((v_current.product_id <> p_product or v_person_changed) and v_number = v_current.number)) then
    -- Not counting the product being corrected.
    update public.account_products set number = null where id = p_holding;
    v_number := public.cardfolio_next_number(p_household, v_person, p_product);
  end if;
  update public.account_products set
    product_id = p_product,
    number = case when v_approved then v_number end,
    annual_fee_cents = coalesce(p_annual_fee_cents, 0),
    last4 = nullif(p_last4, '')
  where id = p_holding;

  -- The first product starts when the account was approved (or applied, while pending).
  if p_started_on is not null then
    select * into v_first from public.account_products
      where household_id = p_household and account_id = p_account
      order by started_on, id limit 1;
    if found and v_first.started_on <> p_started_on then
      update public.account_products set started_on = p_started_on where id = v_first.id;
    end if;
  end if;
end;
$$;

revoke all on function public.cardfolio_update_account(uuid, bigint, jsonb, bigint, bigint, integer, integer, text, date) from public, anon;
grant execute on function public.cardfolio_update_account(uuid, bigint, jsonb, bigint, bigint, integer, integer, text, date) to authenticated, service_role;
