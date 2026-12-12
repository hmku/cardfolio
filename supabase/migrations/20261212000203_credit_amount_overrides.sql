-- A monthly credit's amount in particular months, as {"<month 1-12>": <cents>}: Amex's Uber Cash
-- is $15 a month but $35 in December, so {"12": 3500}. Other months use amount_cents. The app
-- ignores entries that aren't a month 1-12 with a positive amount, and overrides on credits that
-- aren't monthly (creditAmount in app/lib/core/credits.ts). Null: the same every month.
-- Members already have table-level select/insert/update on credits, which covers the column.
alter table public.credits
  add column amount_overrides jsonb check (amount_overrides is null or jsonb_typeof(amount_overrides) = 'object');
