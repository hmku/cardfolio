-- "Apply to past" for a category rule, in the database instead of the browser (which loaded every
-- candidate row and updated the matches 200 ids at a time).
--
-- Same rules as at sync time (matchRule in app/lib/core/finance.ts; transactionsForRule there is
-- the TypeScript reference, tested in tests/finance.test.ts):
--   * a rule matches when its trimmed, lowercased text is a substring of the lowercased merchant
--     name ('merchant'), description ('name') or either ('any'), on its account if it has one;
--   * among the rules matching a transaction, an account-specific rule beats a general one, then
--     the longest text, then the oldest rule (lowest id): the rule is applied only where it wins;
--   * transactions categorized by hand (category_source 'manual') are never touched;
--   * only rows it would change are written (category, source 'rule', and excluded when the rule
--     sets it). Returns how many changed.
--
-- security invoker: row-level security and the browser's column grants on transactions
-- (category_id, category_source, excluded) apply to the caller.

create or replace function public.cardfolio_rule_matches(p_field text, p_text text, p_name text, p_merchant text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case p_field
    when 'merchant' then strpos(lower(coalesce(p_merchant, '')), p_text) > 0
    when 'name' then strpos(lower(p_name), p_text) > 0
    else strpos(lower(coalesce(p_merchant, '')), p_text) > 0 or strpos(lower(p_name), p_text) > 0
  end;
$$;

create or replace function public.cardfolio_apply_rule(p_rule bigint)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_rule public.category_rules;
  v_text text;
  v_length integer;
  v_specific boolean;
  v_pattern text;
  v_changed integer;
begin
  select * into v_rule from public.category_rules where id = p_rule;
  if not found then raise exception 'That rule wasn''t found.'; end if;
  v_text := lower(btrim(v_rule.match_text));
  if v_text = '' then return 0; end if;
  v_length := length(btrim(v_rule.match_text));
  v_specific := v_rule.plaid_account_id is not null;
  -- A "contains" pattern for search_text (merchant, description and notes), which the trigram
  -- index serves; the exact field check follows.
  v_pattern := '%' || replace(replace(replace(v_text, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  update public.transactions t
  set category_id = v_rule.category_id,
      category_source = 'rule',
      excluded = coalesce(v_rule.set_excluded, t.excluded)
  where t.household_id = v_rule.household_id
    and t.category_source is distinct from 'manual'
    and (v_rule.plaid_account_id is null or t.plaid_account_id = v_rule.plaid_account_id)
    and t.search_text like v_pattern
    and public.cardfolio_rule_matches(v_rule.match_field, v_text, t.name, t.merchant_name)
    -- No other rule that matches this transaction outranks this one.
    and not exists (
      select 1 from public.category_rules r
      where r.household_id = v_rule.household_id
        and r.id <> v_rule.id
        and btrim(r.match_text) <> ''
        and (r.plaid_account_id is null or r.plaid_account_id = t.plaid_account_id)
        and public.cardfolio_rule_matches(r.match_field, lower(btrim(r.match_text)), t.name, t.merchant_name)
        and (
          ((r.plaid_account_id is not null) and not v_specific)
          or ((r.plaid_account_id is not null) = v_specific and (
            length(btrim(r.match_text)) > v_length
            or (length(btrim(r.match_text)) = v_length and r.id < v_rule.id)))
        )
    )
    -- Only rows the rule would change.
    and (t.category_id is distinct from v_rule.category_id
      or t.category_source is distinct from 'rule'
      or (v_rule.set_excluded is not null and t.excluded <> v_rule.set_excluded));
  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

revoke all on function public.cardfolio_rule_matches(text, text, text, text) from public, anon;
revoke all on function public.cardfolio_apply_rule(bigint) from public, anon;
grant execute on function public.cardfolio_rule_matches(text, text, text, text) to authenticated, service_role;
grant execute on function public.cardfolio_apply_rule(bigint) to authenticated, service_role;
