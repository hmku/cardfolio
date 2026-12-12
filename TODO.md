# Cardfolio to-do

Open items, newest decisions first within each section. Check items off (`- [x]`) when
done and move them to **Done** with the date.

## Needs Harrison

- [ ] **Turn on reminders** on each device (Settings → Reminders → Turn on, then Send a test).
      On iPhone, add the site to the home screen first and turn it on from there. Sophia too.
- [ ] **Fill in the last digits 1Password didn't cover** (card drawer → Last digits):
  - No 1Password entry: al biz HK3, biz gold SL1, biz green HK3 and HK4, biz plat SL3 and
    SL4, cfu HK1–3, csr HK5, citi custom cash HK1, hh base HK1, redcard SL4, united explorer
    HK1–2, united gateway HK2. Amex and Chase sometimes keep the number on a product change,
    so these may share digits with the card before or after.
  - Check: 1Password "United Gateway (HK1)" wasn't entered, since the account went
    Explorer → Gateway → Explorer → Gateway; put it on whichever product had that number.
  - Check: csr HK3 got the 1Password "CSR (HK3)" digits, though 1Password doesn't mark it closed; it may be the current
    card (csr HK5).
  - Check: biz green SL3 got "Biz Green (SL3) (downgraded)" and biz green SL4 got
    1Password "Biz Green (SL3) (was biz plat SL4)"; rename that 1Password entry to SL4.
  - Check: amex gold (SL1) got the digits from the untagged 1Password "Amex Gold".
  - Not entered (no matching Cardfolio card): Amex Biz Gold Jacq, the Biz Green
    employee/additional cards (G1-HK, G1-SL, G2-SL, G4-HK, P1-HK, P2-HK, P2-SL, P3-HK, P3-VC,
    P4-VC, P6-HK), AA Aviator (SK1) and (SL1-HK), JetBlue Biz (SL1-HK), Amex Employee Cards,
    Beniversal, Navia and Fidelity.
- [ ] **Check the imported data** in the app:
  - CSR #5 upgrade date is recorded as 2025-06-01 (the day is a guess).
  - Two accounts were assumed still open because the sheet had no row after a downgrade:
    Harrison's United Gateway (from United Explorer #2, Dec 2024) and Sophia's Biz Green #2
    (from Biz Gold #1, Apr 2026). Close them if that's wrong.
  - Credit checkboxes were guessed from the sheet's `used/total` counts; fix any wrong ones.
- [ ] **Check the Amex Platinum credits** (added 2026-09-29 from public 2026 benefit lists; the
      Amex site itself couldn't be reached): Fine Hotels $300/half, Resy $100/qtr, lululemon $75/qtr,
      Airline fee $200/yr, Digital entertainment $25/mo, Uber Cash $15/mo, Uber One $120/yr,
      Walmart+ $12.95/mo, CLEAR $209/yr, Oura $200/yr, Equinox $300/yr. Delete any you won't
      use in Settings → Card types and credits, or mark them not enrolled per card.
- [ ] **Set Uber Cash's December amount** once migration `20261212000203` is applied: Settings →
      Card types and credits → Amex Platinum → Uber Cash → in the select under it pick
      "December amount" and enter 35. December then counts $35 (a $15 use shows as partly
      used). Do the same for any other monthly credit that changes in one month.
- [ ] **Apply the credit migrations** `20261212000201_credit_dismissals.sql`,
      `20261212000202_credit_match_keywords.sql` and `20261212000203_credit_amount_overrides.sql`.
      Until then dismissals stay per browser and the new Settings fields don't save. Afterwards,
      open Cardfolio once in each browser that dismissed suggestions (Harrison's and Sophia's
      phones and computers): its old list moves into the shared table on that first load.
- [ ] Stop editing the tracker, credits and stats tabs of the Google Sheet once the app is
      the source of truth.
- [ ] **Monarch Money leftovers** from the 2026-11-01 manual cleanup:
  - Two closed Monarch cards match nothing in Cardfolio: "HARRISON KU -11017 (...1017)" and
    "-51044 (...1044)" (last synced 2022). Rename them or add the cards to Cardfolio.
  - Guesses to confirm: Sophia's Monarch "delta biz gold SL4" (...1002, first charge April 2026)
    doesn't match Cardfolio's SL4 last digits (31004). Monarch's "biz plat HK9" (...1005) also
    holds biz plat HK6's history (same last 4).
  - Monarch's cic HK8 ends in ...3624, but Cardfolio (from 1Password) has ...9182. Check the
    Chase app or the physical card: if the card was replaced, update the last digits in
    Cardfolio and 1Password.
  - No Monarch account yet for delta biz gold SL5 and Sophia's venture, citi premier, ha biz,
    aa mileup and redcards. Connect them in Monarch if wanted.
  - Until there's a real sync, rename and close Monarch accounts by hand whenever a card
    opens, changes product or closes in Cardfolio.

- [ ] **Apply migrations `20261212000301`–`20261212000303`** (transfers, manual account
      `archived_at`, `cardfolio_apply_rule`) before deploying the matching code: Transactions and
      Cash flow read `transactions.transfer_transaction_id`, Accounts reads
      `manual_accounts.archived_at`, and "Apply to past" calls `cardfolio_apply_rule`. The first
      sync after that links past card payments/transfers too (the matcher reads all unlinked ones).

## Optional setup

- [ ] **Google Sheet copy**: create a Google Cloud service account with the Sheets API,
      share an empty spreadsheet with it, and set `GOOGLE_SERVICE_ACCOUNT_EMAIL`,
      `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` and `CARDFOLIO_EXPORT_SPREADSHEET_ID` in Vercel
      (see README).

## Review follow-ups

- [ ] **Apply migrations** `20261212000101_update_account.sql` (card edits as one transaction)
      and `20261212000102_plaid_soft_disconnect.sql` (disconnect keeps history) to Supabase
      before deploying the code that calls them: editing a card and disconnecting a bank fail
      until they're applied. Then edit a card (e.g. move it to the other cardholder and back)
      and check its numbers.
- [ ] Disconnected logins' accounts still show on Accounts (no balance, "Last synced" from
      before) and in the Investments account picker. Decide: hide them there, or show a
      "Disconnected" tag (`BankAccount.disconnectedAt`, `BankLogin.removedAt`). There's no way
      to delete a disconnected login's history from the app yet (SQL: delete the
      `plaid_items` row with `removed_at` set; its accounts, transactions and snapshots cascade).
- [ ] Connecting a disconnected login again deletes the kept accounts' transactions from the
      last 730 days (the new login pulls them again), so categories and notes set by hand on
      those are lost, and a bank that returns less than 730 days leaves a gap. If that bites,
      match old and new transactions (account, date, amount, description) and copy the user
      fields instead.
- [ ] Disconnecting a login whose accounts another connection of the same login skips
      (`ignored_accounts`, the "connect again for Investments" case) leaves those accounts
      unsynced by either; reconnect the remaining login's other product or remove the ids from
      its `ignored_accounts` by hand.


## Agents

- [ ] (Parked) Agent access over MCP. Built and then removed on 2026-09-30 because clients
      like ChatGPT and claude.ai connectors need an OAuth sign-in, not a pasted key; agents use
      the web app for now. To bring it back, restore `app/api/mcp/`, `app/lib/agent/`,
      `app/components/AgentSettings.tsx` and `docs/agents.md` from commit `d778d8b`, re-add the
      `agent_keys` and `change_log` tables (and the `'agent'` credit-use source) from
      `20260930000001_agent_api.sql` in a new migration, then add OAuth in front of `/api/mcp`.

## Ideas / later

- [ ] Try the README's "Set up your own copy" guide from a fresh fork with a new Supabase
      project and Vercel site, and fix anything that trips.

- [ ] Connect real logins (Production uses real banks since 2026-11-02).
  - [ ] Harrison: connect the most valuable logins first (10 free Trial connections for good).
        Sophia connects her own. Check each card's match in Settings → Bank connections.
  - [ ] Check OAuth banks (Chase, Capital One, Citi…) on the iPhone home-screen app: Link may
        need a `redirect_uri` registered in the Plaid dashboard for that.
- [ ] **Finance backbone follow-ups** (built 2026-11-02 on branch `claude/gracious-mccarthy-z3tj8l`):
  - [ ] Check in Plaid's dashboard (Developers → Webhooks/Logs) that webhook deliveries to
        `/api/plaid/webhook` return 200 once real logins are connected.
  - [ ] Check the second cron (`/api/cron/sync`, 10:00 UTC) shows in Vercel → Settings → Cron
        Jobs and that `maxDuration = 300` is allowed on the plan (Hobby with Fluid compute allows
        300s; otherwise lower it in `app/api/cron/sync/route.ts` and `app/api/plaid/sync/route.ts`).
  - [ ] Add the manual account "Edgar Street Capital": Accounts tab → "+ Add a manual
        account", kind Private investment, Asset, current value, owner. It then shows on
        Investments as one position. Update the value there whenever a statement arrives
        (each save adds a point to the history).
  - [ ] Investments/Accounts guesses to check with real data: Plaid investment accounts'
        cash shows up as a cash holding (otherwise the Investments total misses uninvested
        cash; an account with no holdings at all is counted at its balance); which Plaid
        subtypes count as Retirement (`RETIREMENT_SUBTYPES` in `app/lib/core/investments.ts`,
        HSAs included); activity type grouping (`activityKind`).
  - [ ] A closed Plaid account carries its last balance forward in net worth history. Revisit
        if that reads wrong. The Investments chart still leaves archived manual investments out
        entirely; give it the same `archived_at` cut-off as Accounts if that matters.
  - [ ] Idea: backfill investment value history from investment transactions and prices
        (Plaid gives 24 months of transactions but no past balances).
  - [ ] Guesses to check with real data: default category mapping (Plaid PFC v2 codes in
        `cardfolio_seed_categories`), and that Amex/Chase return Liabilities for every card.
  - [ ] Supabase security advisor will flag the `plaid_item_status` view (it filters by
        `is_cardfolio_member` itself rather than using security_invoker); that's intended.
- [ ] **Transactions and Cash flow follow-ups** (pages built 2026-11-02; Transactions and Cash
      flow are in Done):
  - [ ] Look at both tabs with real (or Sandbox) transactions, on a phone and on desktop, in
        light and dark mode. They were only built against tests and type checks: check the date
        groups, the row layout at phone width, the bulk bar, the month chart's tooltip and bars,
        and that linked cards show their short name (e.g. "biz plat HK9").
  - [ ] Check that Plaid's merchant logos (`logo_url`) load; rows fall back to the category
        emoji when they don't.
  - [ ] Ideas: split a transaction, tags, recurring/subscription detection, a budget per
        category, keyboard shortcuts (j/k, c for category), the "to review" count on the
        Transactions tab button itself (today it's in the page's toolbar).
  - [ ] `cardfolio_apply_rule` (Postgres) and `matchRule` (TypeScript, used by the sync) must
        stay in step: change both together (`transactionsForRule` is the tested reference).
  - [ ] Cash flow counts uncategorized money in as income and money out as spending. If card
        payments or transfers land uncategorized, they inflate both; fix their category (or add a
        rule) rather than changing the math.
- [ ] **Transfers follow-ups** (built 2026-12-12, `app/lib/core/transfers.ts`):
  - [ ] Once a checking account is connected, check the pairs on Transactions (rows tagged
        "Transfer"; open one to see "Linked to …"). Today only Amex cards are connected, so
        card payments have no other side and simply keep their transfer category.
  - [ ] Tune the guesses with real data: a 5-day window, and both sides must look like a
        transfer (a transfer category, Plaid's TRANSFER_IN/OUT or LOAN_PAYMENTS, or a keyword:
        payment, pymt, autopay, transfer, xfer, thank you, zelle).
  - [ ] Idea: link a pair by hand from the drawer ("Link to …") for pairs the matcher misses;
        today the drawer can only unlink (which also stops the sync relinking them).
  - [ ] Linking doesn't change the category: a linked pair in an expense category still shows
        that category in the list (with a "Transfer" tag) but never counts in cash flow.
- [ ] **Card features from Plaid follow-ups** (built 2026-11-02, see README → "What a linked card adds"):
  - [ ] Recheck the credit matcher once Chase and Sophia's Amex are connected (Transactions tab,
        search "credit"); Amex Platinum/Business Platinum descriptions were checked 2026-11-03.
        Chase's CSP "Hotel" and CSR "Travel"/"Dining" credits only match their own name for now.
  - [ ] After the first month boundary with real postings (early January 2027), check the
        period-boundary rule (`carriedPostings` in `app/lib/core/card-plaid.ts`): a credit
        marked used late last period and credited in the first 14 days of this one should show
        confirmed and not be suggested again. A posting early in a period for a credit not used
        at all last period is still suggested for the current period: if those keep belonging
        to last period, record them there by hand (the grid only edits the current period) or
        add a "record for last period" choice to the suggestion.
  - [ ] Settings edits one month's amount per credit ("December amount"); the data
        (`credits.amount_overrides`) allows every month. Add more rows if a credit ever needs two.
  - [ ] `credit_dismissals` only loads keys from the last ~430 days and never deletes old
        rows; prune them (e.g. in the reminder cron) if the table grows large.
  - [ ] Dismissal changes reach the other member's open page through realtime or on the next
        focus/reload; realtime isn't checked from the agent container (see AGENTS.md).
  - [ ] If a credit keeps showing "hasn't posted" although it did, its bank description doesn't
        match: add an alias in `CREDIT_ALIASES` (`app/lib/core/card-plaid.ts`).
  - [ ] Check that bonus spend roughly matches the issuer's tracker for a card in its window,
        and that Liabilities' due dates and `is_overdue` look right for Amex and Chase.
  - [ ] Not tried in a browser with real data yet (built without signing in): open a linked
        card's drawer, the Credits "From your bank" list and the Cards Balance column on a
        phone and desktop.
- [ ] Plaid background (Harrison and Sophia each connect their own bank logins). Research from 2026-10-07 (plaid.com was unreachable from
      the agent's container, so check these on the Plaid Dashboard):
  - Sign up as a new team for the free **Trial plan** (teams created after 2026-04-15; no
    company or security questionnaire needed). Real data, includes Transactions and
    Liabilities, but a lifetime cap of **10 Items** (one per bank login), and removing or
    re-linking an Item doesn't free a slot. Link the most valuable logins first.
  - Paid pay-as-you-go is billed per Item per month per product. Prices aren't public;
    reported ~$0.30 per Item per month for Transactions (Liabilities unknown), so roughly
    $5–8/month for 8–12 logins.
  - Chase consent expires (6 or 12 months), and the login must then be re-linked.
  - Plaid's account `mask` is up to 4 characters, so Amex's 5 digits won't match exactly;
    match on the last 4.
  - Cheap fallback: SimpleFIN Bridge ($15/year, up to 25 banks, daily transactions and
    balances, but no due dates or statement balances).
- [ ] Credit history view: past periods per card (e.g. last year's Dell credit on every Biz Plat).
- [ ] Native mobile app (Expo) reusing `app/lib/core`, only if the home-screen web app
      feels limiting.
- [ ] Shared credits across card types (Airline fee, Fine Hotels and CLEAR are identical on
      amex plat and biz plat). For now they're kept in sync by hand: same name, amount, cadence
      and reminder setting. A real merge needs a credit-to-product link table plus grid,
      Settings, reminder and export changes; only worth it if more overlaps show up.
- [ ] Drop the `legacy_*` tables once nothing from the v1 app is needed.
- [ ] Supabase security advisor: `is_cardfolio_member` / `is_cardfolio_owner` are callable
      via RPC (they only reveal the caller's own membership); consider revoking `anon`.

- [ ] Disconnecting a login leaves its `securities` rows behind (they're household-wide); delete
      securities no holding or investment transaction uses after a disconnect. 13 Sandbox
      securities from testing on 2026-11-02 are still there; remove them with
      `delete from securities s where not exists (select 1 from holdings h where h.security_id = s.id)
      and not exists (select 1 from investment_transactions t where t.security_id = s.id)`.
- [ ] Cash flow opens on the current month, which is nearly empty early in the month; consider
      opening on last month or "Last 12 months" until the 10th or so.
- [ ] Net worth chart's x-axis repeats the same date label when there's only a day or two of
      history.

## Done
- 2026-12-12: Review follow-ups (server): editing a card is one Postgres transaction
  (`cardfolio_update_account`, also when moving it to the other cardholder); the reminder cron
  reads logins from `plaid_items` (`loadServerBankLogins`), so it knows each login's history
  status; `isDuplicateLogin` removed (its cases now test `planLoginConnect`); inviting someone
  who's already a member says so instead of resetting them to pending; an investments sync
  deletes stored investment transactions in its 24-month window that Plaid no longer returns.
- 2026-12-12: Disconnecting a bank keeps its history: the login is removed at Plaid and marked
  removed (`plaid_items.removed_at`, token cleared), its accounts are marked disconnected and
  keep their transactions, investment transactions and balance history (a zero snapshot ends
  them in net worth), holdings are deleted. Removed logins are never synced, are hidden from
  Settings → Bank connections, and don't count as duplicates; connecting the same login again
  continues the kept accounts (card links, owners, rules, older history).
- 2026-12-12: Credit follow-ups. Dismissed/accepted bank suggestions and dismissed "hasn't
  posted" checks are shared by the household (`credit_dismissals`, migration
  `20261212000201`; each browser's old localStorage list moves there on first load, Undo
  deletes the row). Credits get optional "Extra bank words" (`credits.match_keywords`,
  `20261212000202`), added to the built-in alias/name keywords, and monthly credits an amount
  per month (`credits.amount_overrides`, `20261212000203`, "December amount" in Settings) used
  for that month's state, suggestions cap, column header, To do, reminders and export
  (`creditAmount` in `app/lib/core/credits.ts`). Period boundaries: a posting in the first 14
  days of a period counts for the previous period when its credit was marked used by hand
  there and isn't covered yet (confirms it, isn't suggested); the previous period's checks
  stay in To do for those 14 days. Undated imported uses wait from the period's start and
  never become To do checks.
- 2026-12-12: Transactions follow-ups: card payments and transfers between the household's
  accounts are paired after each sync and left out of cash flow (Plaid Phase 3, migration
  `20261212000301`); choosing a category (one or in bulk) marks it reviewed; the bulk picker
  can clear the category; a "N to review" toggle counts unreviewed transactions matching the
  other filters; "Export CSV" downloads the filtered list; rules are edited in place in Manage
  categories; "Apply to past" runs in Postgres (`cardfolio_apply_rule`, `20261212000303`);
  net worth history counts an archived manual account through the day it was archived
  (`manual_accounts.archived_at`, `20261212000302`).
- 2026-12-12: 5/24 follows the data points instead of 730 days: a card drops off on the first
  day of the month after its 24-month anniversary (`fiveTwentyFourDrop` in
  `app/lib/core/stats.ts`), so the Dec 2024 cards drop Jan 1, 2027, not Dec 8 / Dec 14.
- 2026-12-12: Review and cleanup pass (three agents: credits, finance pages, server). Credit
  checks pool every Plaid card linked to an account, follow credits that post after a product
  change, don't re-suggest postings that confirm a partial use marked by hand, and no longer
  flash "not posted" right after a tap. Connecting a bank removes the Plaid login again if any
  step fails before it's saved (it used to stay live and use up a Trial connection); bad
  request bodies get 400s; the Google Sheet export and balance snapshots use the household's
  time zone for "today"; one household's error no longer stops the reminder cron; hidden
  members don't see investment counts after a sync. Finance: the drawer's "Always
  categorize" uses the account's own rule, deleting a category lets rules categorize its
  transactions again, the 12-month Cash flow comparison counts Feb 29, and a slow reload
  can't overwrite newer chart data. Last year's dates show their year ("Dec 23, 2025").
- 2026-12-12: Credit confirmations: credits checked off by hand on a Plaid-linked card are
  checked against the bank's statement credits (`creditConfirmations` in
  `app/lib/core/card-plaid.ts`): the Credits grid and card drawer show confirmed / waiting /
  never posted, and a credit that hasn't posted 10 days after it was marked shows in To do.
- 2026-11-03: Credit matcher checked against two years of real Amex postings: "Platinum Hotel
  Credit" now counts as Fine Hotels, and a bare "Hilton" posting is the Business Platinum Hilton
  credit (not flagged "could be a refund"). Dell, ChatGPT, Delta Stays, CLEAR, Wireless, Uber One,
  Resy, lululemon, digital entertainment and airline fee descriptions already matched; airline
  and hotel refunds still don't. Tests use the real descriptions.
- 2026-11-03: Code review loop (two rounds over server, data, core, Cards and finance pages; ~120
  confirmed findings fixed). Highlights: hide_investments enforced in every Plaid route, reconnect
  flags survive syncs, a per-login sync lease (`plaid_items.sync_started_at`), the same bank login
  can't be connected twice (Investments on a connected bank login reuses it via `ignored_accounts`),
  members can't rewrite synced transaction fields, keyset paging for transactions and investment
  activity, stale portfolio reloads no longer overwrite newer data, card names and last digits
  line up on Cards, and the Cash flow tab redesign (flow diagram, category colors, changes vs last
  period, partial periods compared fairly).
- 2026-11-03: Applied the finance security migrations to Supabase: `20261103000101_data_finance_grants.sql`
  (members can only read synced Plaid data, plus edit a transaction's category, notes, excluded and
  reviewed; checked `authenticated` has only SELECT on `transactions` and `holdings`),
  `20261103000102_server_hide_investment_items.sql` and `20261103000202_server_sync_lease_shared_logins.sql`
  (`plaid_items.sync_started_at`, `ignored_accounts`).

- 2026-11-02: Cleared finished Plaid items from the open list: the finance migration is
  applied, `PLAID_WEBHOOK_URL` is set, the Sandbox sync was tried end to end, the finance
  pages are built, and the old "Plaid details" idea shipped as the card features from Plaid.
- 2026-11-02: Core fixes from review: money reads "$12.50" / "−$12.34" (not "$12.5" /
  "$-12.34"); Plaid's legacy transactions webhooks are ignored (each update used to start two
  syncs); an ITEM error that isn't a login problem (an outage) no longer clears "reconnect";
  a card stops being "overdue" once the minimum is paid; a credit posted on a product-change
  day matches the new product; the annual fee review window uses calendar anniversaries; one
  bank account label everywhere (`app/lib/presentation/account-labels.ts`).
- 2026-11-02: Card matching uses card type + cardholder + last digits. Connecting asks whose login
  it is (`plaid_items.person_id`, migration `20261102000004_plaid_item_person.sql`); only that
  person's open cards are candidates (inferred from the clear matches when not set), several
  candidates are narrowed by Plaid's account name vs the card type, and a card with no digits
  of its own uses its account's earlier ones (Amex keeps the number through a downgrade). Each
  login's owner can be changed in Settings → Bank connections, which re-runs matching. Linked
  Harrison's Amex login (10 cards) by hand the same way.
- 2026-11-02: Tested the branch preview end to end with Plaid Sandbox (two fake logins): sync
  pulled 434 transactions (all categorized), balances, a card due date, 13 holdings and
  snapshots; Transactions, Cash flow, Accounts and Investments rendered on desktop and phone;
  the test member saw no investment data until `hide_investments` was briefly turned off.
  Fake logins disconnected afterwards. `PLAID_WEBHOOK_URL` set for Production.
- 2026-11-02: Accounts and Investments pages. Accounts: net worth, assets and debts with a
  net worth chart (1M–All, change over the period) from `balance_snapshots`; accounts grouped
  Cash / Credit cards (short card name, statement balance, due date) / Investments /
  Retirement / Loans / Other with totals; owner filter and inline owner picker; account
  drawer with balance history, details and "Show transactions"; manual accounts
  add/edit/archive/delete. Investments: value, cost basis and unrealized gain, value chart,
  allocation by type and by account, holdings by security with per-account rows, sorting,
  account and owner filters, recent activity with type filter. Pure logic in
  `app/lib/core/investments.ts` (tested); hand-rolled SVG charts in
  `app/components/FinanceChart.tsx`. Checked with fake data only, not against real Plaid data.

- 2026-11-02: Members can be barred from investments (`household_members.hide_investments`,
  migration `20261102000003_hide_investments.sql`, applied). Row-level security hides Plaid
  investment accounts (brokerage, IRA, 401(k)), their holdings, investment transactions,
  transactions and balance history, and manual accounts of an investment kind; the bank
  connections list hides them too. Set for the test member devtest068. There's no toggle in
  Settings yet: `update household_members set hide_investments = true where email = …`.

- 2026-11-02: Transactions and Cash flow tabs. **Transactions**: search (debounced, merchant,
  description and notes), date presets (this month, last month, last 90 days, this year,
  custom), and a Filters panel (category incl. Uncategorized, money in/out, accounts, show
  excluded, unreviewed only); a list grouped by day that loads 100 at a time as you scroll;
  rows show the merchant logo or category emoji, category, the account (linked cards by short
  name), amount and pending. Tap a row for a drawer: category (searchable), notes, exclude
  from cash flow, reviewed, and "Always categorize <merchant> as …" (adds a rule, then offers
  to apply it to past transactions). Checkboxes select rows for bulk category, exclude/include
  and mark reviewed. "Manage categories" edits categories (emoji, name, kind, delete) and
  rules. **Cash flow**: a month picker (or last 12 months), income, spending and net with the
  savings rate, a 12-month income vs spending chart (tap a month), spending and income by
  category and top merchants; tapping a category or merchant opens Transactions filtered to it
  for that period. Aggregation in `app/lib/core/finance.ts` (`cashFlowBreakdown`,
  `datePresetRange`, …), tested. No database changes.
- 2026-11-02: Card features from Plaid (Phase 3, `app/lib/core/card-plaid.ts`, tests in
  `tests/card-plaid.test.ts`). Linked cards show their balance and statement ("$1,234 due
  Nov 20") in the Cards table (new Balance column), tiles and the drawer's "From your bank"
  section; To do and push reminders get "Pay" items for unpaid statements due within 5 days
  and "Overdue" alerts. Bonus tags and To do items show spend so far ("$3,210 of $5,000 spent,
  48 days left") with a warning when Plaid's history starts after approval. Statement credits
  in a card's transactions are suggested under "From your bank" on Credits and in the drawer
  (Record saves the use with source `plaid`; Dismiss hides it in that browser), and matching
  cells get a dashed green outline. Annual fee postings show in the drawer and on the
  keep-or-close review. No database changes. Unlinked cards look as before.

- 2026-11-02: Finance backbone (Plaid Phase 2). New migration `20261102000002_finance.sql`:
  balances and card statement details on `plaid_accounts` (now readable by members),
  `transactions` (cents, positive = money in), `categories` (default set seeded from Plaid's
  categories), `category_rules`, `securities`, `holdings`, `investment_transactions`,
  `manual_accounts` and daily `balance_snapshots`; checked on an empty Postgres (PGlite) with
  RLS tests (applied to Supabase 2026-11-02). Sync (`db/plaid-sync.ts`) runs after connecting,
  on "Sync now" in Settings → Bank connections, on verified Plaid webhooks and daily
  (`/api/cron/sync`). New tabs Transactions, Cash flow, Investments and Accounts with
  placeholder lists; the to-do list and search stay on Cards and Credits. (Run against Plaid
  Sandbox later the same day; see the Sandbox test entry above.)
- 2026-11-02: Two connect buttons in Settings → Bank connections: "Connect a bank or card"
  (transactions plus card due dates/balances) and "Connect investments" (holdings plus cash
  transactions); every account in a login is kept, only cards are matched. Tested both in
  Sandbox on the branch preview. The live site now uses real banks (`PLAID_ENV=production`
  for Production; Preview stays on Sandbox).
- 2026-11-02: Plaid Phase 1 tested in Sandbox on production as devtest068: Link opened,
  First Platypus Bank connected with its two fake credit cards (no auto-match, as expected),
  a manual link saved and greyed that card out in the other dropdown, and Disconnect removed
  the item at Plaid and here (tables empty afterwards). The card dropdown now lists open
  cards only (plus whatever is already linked).
- 2026-11-02: Card drawer quick actions. Under the title, a status line ("Open since …",
  "Pending · applied …", "Closed …") and buttons: open cards get "Upgrade / downgrade" and
  "Close card"; pending cards get "Approved" and "Declined". Each opens a small panel (date
  defaulting to today; product changes also take the new card type, fee, optional new last
  digits and an Upgrade/Downgrade toggle; Approved takes optional last digits) with a confirm
  button. Closing, approving and declining save through the same path as the form's Status
  field (any unsaved edits in the form are saved with them). The old "Change product" form
  under Product history is gone; "Undo last change" stays there. Not yet tried on a phone
  against real data.

- 2026-11-01: Entered last digits from 1Password on 111 cards (direct title matches,
  only where the card had none). Leftovers are under Needs Harrison.
- 2026-11-01: Monarch Money cleanup done by hand (no code). Every Monarch credit card account
  is now named with its Cardfolio short name ("biz plat HK8"). 13 accounts were closed on their
  Cardfolio close dates; that includes the stale old-number entries cff HK1, csr HK4 and citi
  premier HK1, whose live accounts are csr HK5, cff HK3 and citi custom cash HK1. 30 cards
  that were already closed in Monarch were renamed too. Newly connected Chase cards were named
  united biz HK1, united biz SL1, cff HK3 and cic HK8 (...3624); the old disconnected cff HK3 entry was closed.
- 2026-10-07: The 1Password last-digits script prints only each card's title and last
  digits (dropped vault, cardholder name, card type and expiry), so its output is safe to paste
  to Claude.
- 2026-10-02: Credit tracking modes (from jjhuang22's "Hide from Credits" PR #2, extended).
  Each credit in Settings is Track + remind, Track quietly, Always used (recurring charges like
  digital entertainment: counted as used every period, shown last with dashed checks, tapping
  explains instead of unticking; a partial amount recorded for a period still takes precedence)
  or Not using (like Oura: hidden from Credits, the card drawer, To do, notifications and
  exports, with history kept). Remind is kept while not tracked, so switching back restores it.
  New `credits.mode` column (`20261002000001_credit_modes.sql`).

- 2026-10-01: The annual fee review skips the year a card is upgraded or downgraded around its
  anniversary (during the review window or up to 60 days before it opens), since that's the
  keep-or-close decision made. It still follows the account's approval anniversary and returns
  the next year. Biz plat HK7 → biz green HK4 (Sep 30) no longer shows a review.
- 2026-10-01: Phones can't zoom the app any more (like a native app): the viewport sets
  `maximum-scale=1, user-scalable=no` (which also stops iOS zooming into focused fields),
  `NoZoom` blocks iOS pinch gestures on touch screens, and `touch-action: manipulation` turns
  off double-tap zoom. Desktop browser zoom still works.
- 2026-09-30: Removed agent (MCP) access for now; see the parked item under Agents. Kept the
  all-or-nothing `cardfolio_*` write functions the app uses. Also removed unused code: the
  Tailwind build setup (never imported), `pushConfigured()`, and exports only used in their
  own file.
- 2026-09-30: Agents can update Cardfolio. `/api/mcp` is an MCP server with tools to read
  cards and card types and to add cards, approve/decline/close them, record upgrades and
  downgrades (and undo them), mark bonuses earned and record credit uses. Keys come from
  Settings → Agents (hash stored; revocable). Every agent write is in `change_log` and shown in
  Settings, and a repeated `source` is skipped. New cards, product changes/undo and credit uses
  now run as single Postgres transactions (`cardfolio_*` functions) for the app too. Tested
  against a local Postgres + PostgREST with a copy of the data (agent flows and the app's own
  credit toggle, add card, product change and undo). Docs: `docs/agents.md`.
- 2026-09-30: Made Cardfolio set-up-able by others. README has a "Set up your own copy"
  guide (fork, Supabase, auth URLs/email, env, first cards, Vercel), the sheet import is
  marked optional, and owner-only notes are trimmed. An empty household shows a "Get started"
  panel (add a cardholder, add cards, add credits) instead of an empty table; "+ Add card"
  opens Settings → Cardholders until there's a cardholder, and saving a card without one
  explains why. `supabase/config.toml` no longer points at the old workers.dev URL. All
  migrations were checked on an empty Postgres; the Supabase/Vercel steps themselves haven't
  been run end to end from a fresh fork.
- 2026-09-30: Credit to-dos (and push reminders) no longer count cards that closed or changed
  product earlier in the period. Biz plat SL3, downgraded to biz green on Jul 2, kept a
  "Hilton $50 on biz plat: 1 card left" to-do even though the Credits tab hides that row.
- 2026-09-30: Cleaned up Settings. Card types with credits come first, and ones with no open
  cards or credits hide behind "Show N card types". Each card type opens into its fields plus
  a "Credits" list, with two-line credit rows and a $ prefix on amounts. The new-credit row has
  its own Remind box. "Review reminders" is now "Review rules" and "Reminders" is now
  "Notifications". Cardholder names can be edited. Blurring an unchanged field no longer
  writes, zero amounts or blank names revert, and "Sure?" on Delete resets after 4 seconds.
  Add credit, add cardholder and invite keep what you typed when the save fails and ignore
  repeat presses (`write()` now resolves to whether it saved). This closes the Settings-drafts
  review follow-up.
- 2026-09-29: Released the code-organization review (`review/code-organization-ui-consistency`):
  one shared card-status module for Cards and Credits (`app/lib/presentation/`), shared card
  identity with last digits on desktop too, a separate to-do component, dialog focus/Escape
  handling and scroll lock, empty Credits search state, and "To do" wording in Settings.
  Amended on merge: kept the violet "kept" tone, neutral fee-soon tags, "Nd left" bonus
  wording, and "renewed/renews" instead of "fee anniversary" for reviews.

- 2026-09-29: Credits tab hides closed cards and earlier products ("Show closed cards" at the
  bottom); biz plat Hilton now sits left of Wireless; added the Amex Platinum credits.

- 2026-09-29: Cards kept open past their first annual fee (over a year old, not in a review
  window) get a light violet shade and a "Kept · $695 fee May 2027" tag; filter them from the
  color key ("kept with a fee").

- 2026-09-29: The card drawer reloads after a product change or undo, so its form shows the
  new card type, fee and number (before, pressing Save could write the old product back).

- 2026-09-29: Date fields on iPhone match the other fields (left-aligned, same height and width).
- 2026-09-29: Cards tab color-coding: red rows to decide (keep or close, missed bonus), amber
  bonuses in progress, blue pending; the color key above the list filters to each. Bonuses
  always show as a pill (green once earned). Opened date is bold on every row. The to-do list
  now sits above the tabs.

- 2026-09-29: UI revamp: two tabs, Cards (every account, newest first; table on desktop,
  tiles on phones; closed & declined behind a toggle) and Credits (the checkbox grids only).
  A to-do list (credits, reviews, bonuses, pending applications) sits at the top of both.
  The per-person filter is gone; the cardholder cards are stats only.

- 2026-09-29: Card labels use cardholder initials like 1Password ("biz plat HK7", "csr SL1");
  initials are editable in Settings → Cardholders and inferred from the sheet on import.

- 2026-09-29: Claude can sign in to production as `devtest068@gmail.com` (member) to test;
  see AGENTS.md → Testing on production.

- 2026-09-29: Sign-in emails sent from cardfolio@harrisonku.com via Resend, with the 6-digit code.
- 2026-09-29: Short card names (the sheet abbreviations, overridable in Settings) in tables,
  tags, due list, toasts and notifications; fixed the phone Timeline where a long product
  history made the pinned first column cover the table.

- 2026-09-29: Rebuilt as a one-page app with product histories and per-card credits;
  imported the sheet; deployed to cardfolio.harrisonku.com.
- 2026-09-29: Push reminders (daily cron), sign-in code entry, 1Password last-digits script.
