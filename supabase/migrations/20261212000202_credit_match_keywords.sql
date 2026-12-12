-- A credit's own bank keywords (Settings → Card types and credits): comma-separated phrases
-- that identify its statement credits on a bank feed, used in addition to the built-in alias or
-- the credit's name (creditKeywords in app/lib/core/card-plaid.ts). Null: built-in only.
-- Members already have table-level select/insert/update on credits, which covers the column.
alter table public.credits
  add column match_keywords text check (match_keywords is null or length(match_keywords) <= 500);
