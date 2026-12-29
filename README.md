# Cardfolio

Cardfolio is a private household credit card tracker, growing into a household finance app
(transactions, cash flow, investments and net worth from Plaid). Tabs along the top: Cards,
Credits, Transactions, Cash flow, Investments and Accounts. The card tabs:

- **Cardholder stats**: open and closed cards, 5/24 count and when it next drops.
- **To do**, above both tabs: credits ending within a month, annual fee reviews, bonus
  deadlines and pending applications.
- **Cards**: every current account, newest first. A table on desktop and tiles on phones,
  with red decision rows, amber bonuses in progress, blue pending applications, violet
  fee cards kept past their first year, and a
  color key that filters the list. Closed and declined cards sit behind a toggle.
- **Credits**: one group per card type, one row per card, one checkbox column per credit.
  Tap a box to mark a credit used; press and hold (or right-click) to log a partial amount
  or mark it not enrolled. The footer shows the current period's `used/tracked` count.
  Closed cards and earlier products are hidden behind "Show closed cards".
  Each credit is set in Settings to **Track + remind**, **Track quietly** (never in To do),
  **Always used** (a recurring charge: its column comes last with dashed checks and counts as
  used every period without ticking) or **Not using** (hidden everywhere but Settings; history
  kept, and switching back restores it).
- **Transactions**: every synced transaction, newest first and grouped by day, with search,
  date presets and filters (account, category, money in/out, excluded, unreviewed). Tap one
  to change its category (which also marks it reviewed), add notes, exclude it from cash flow
  or mark it reviewed, or to always categorize that merchant (a rule, optionally applied to
  past transactions). Tick several to change them together (set or clear the category,
  exclude, mark reviewed). "N to review" counts unreviewed transactions matching the other
  filters and toggles "Unreviewed only". "Export CSV" downloads every transaction matching the
  filters. A transfer between your own accounts (a card payment from checking) shows
  "Transfer" and, in the drawer, what it's linked to, with Unlink. "Manage categories" edits
  categories and rules (edit a rule in place, then save or save and apply to past).
- **Cash flow**: income, spending, net and savings rate for a month or the last 12 months,
  a monthly income vs spending chart, and spending and income by category plus top
  merchants. Tap a category or merchant to see its transactions. Transfers (like card
  payments: a transfer category or a linked pair) and excluded transactions never count.
- **Investments**: total value, cost basis and unrealized gain; value over time (history
  starts when an account is connected); allocation by type and by account; holdings
  combined across accounts by security (tap one held in several accounts to see each);
  recent buys, sells, dividends, contributions and fees. Filter by account or owner.
  Manual investments (e.g. Example Street Capital) count as one position each.
- **Accounts**: net worth, assets and debts with a net worth chart (1M to All) and accounts
  grouped as Cash, Credit cards, Investments, Retirement, Loans and Other. Filter by owner
  and set an account's owner inline. Tap an account for its balance history and details.
  "+ Add a manual account" covers what Plaid can't see (private investments, a house, a car,
  a loan); saving a new balance adds a point to the history.

Card types and their credits, review rules, notifications, cardholders, sign-in access and
exports live in **Settings**. Card types with no open cards and no credits are tucked behind
a "Show N card types" button. Fields save when you leave them. Changes appear live for
everyone signed in.

## How the data is organized

| Table | What it holds |
|---|---|
| `people` | Cardholders. Separate from sign-in members (someone can hold cards without signing in). |
| `products` | Card types, e.g. "Chase Sapphire Reserve", with issuer, kind (personal / business / other) and usual fee. `slug` is the sheet's short name (`csr`). |
| `accounts` | One row per credit line: applied/approved dates, how it was opened, status, closing date, welcome bonus, notes. |
| `account_products` | The products an account has been over time. An upgrade or downgrade ends one row and starts the next; the account itself stays open. Each row stores its **card number** (`CSR #5`: the 5th time that person held a CSR, counting product changes) and optional **last digits**. |
| `credits` | Recurring credits on a card type: amount, cadence (monthly, quarterly, twice a year, calendar year, card year), `mode` (`track`, `auto` = always used, `skip` = not using) and whether to remind. Optional `match_keywords` (extra comma-separated bank-description phrases) and, for monthly credits, `amount_overrides` (a different amount in some months, `{"12": 3500}` = $35 in December). |
| `credit_uses` | A credit used on a specific card in a specific period. Partial amounts add up. `source` is `manual`, `import` or `plaid` (a bank suggestion someone accepted). |
| `credit_opt_outs` | Credits not tracked on a specific card ("not enrolled"). |
| `credit_dismissals` | Bank credit suggestions dismissed or accepted, and "hasn't posted" checks dismissed, shared by the household (one row per key; Undo deletes it). |
| `action_rules` | Review rules (annual fee window, NLL, Ink Cash, RedCard). |
| `plaid_items` | Bank logins connected through Plaid (access token encrypted), with sync status and the `/transactions/sync` cursor. A disconnected login stays with `removed_at` set and no token, so its accounts keep their history. Server-only; browsers see the token-free view `plaid_item_status` (server code reads `plaid_items` itself: the view filters by the signed-in member). |
| `plaid_accounts` | The accounts in each login (cards, checking, brokerage…), a card's link to `accounts`, balances (current, available, limit, as Plaid reports them: a card's balance is the positive amount owed), card statement details from Liabilities (last statement, minimum payment, due date, last payment) and an optional owner (`person_id`). `disconnected_at` is set when its login was disconnected: it keeps its transactions and history but has no balance. Members can read it and set `person_id`. |
| `transactions` | One row per Plaid transaction. `amount_cents` is **positive for money in, negative for money out** (Plaid's sign flipped). Plaid's merchant, logo and personal finance category are kept; members may change `category_id` (with `category_source = 'manual'`), `notes`, `excluded` (hide from cash flow) and `reviewed`. `transfer_transaction_id` links the two sides of a transfer between the household's accounts (both rows point at each other; never in cash flow); `transfer_dismissed` marks a pair a member unlinked so the sync leaves it alone. `search_text` (merchant, description, notes, lower-cased, trigram-indexed) backs search. |
| `categories` | The household's categories: name, `kind` (`income`, `expense`, `transfer`; transfers never count in cash flow), emoji, color, sort, and the Plaid category codes (`plaid_categories`) that map to it by default. A default set is added for each household. |
| `category_rules` | "Merchant or description contains …" (optionally on one account) → category, optionally also excluded. Account-specific rules win, then the longest text. "Apply to past" runs in Postgres (`cardfolio_apply_rule`). |
| `securities`, `holdings`, `investment_transactions` | Investments from Plaid: securities, current positions per account (quantity, cost basis, institution price and value) and the last 24 months of buys, sells, dividends and fees (`amount_cents` positive = cash into the account). |
| `manual_accounts` | Accounts Plaid can't see (private investments like Example Street Capital, real estate, vehicles, loans): kind, balance, `liability`, optional owner, `archived` (with `archived_at`, set by a trigger; net worth history counts an archived account through that day). Managed in the browser. |
| `balance_snapshots` | One balance per account per day (Plaid or manual), as the account's contribution to net worth: assets positive, debts negative. Drives the net worth history. |

Synced Plaid data is written only by the server; browsers read it under row-level security.
Pages read it through `app/lib/finance-data.ts`; the pure logic (sign handling, categories,
rules, snapshots, cash flow) is in `app/lib/core/finance.ts`.

Rules that follow from this:

- **5/24** counts accounts (not products) whose first product is personal and that were
  approved in the last 24 months. Product changes never count. A card drops off on the first
  day of the month after its 24-month anniversary (approved Jan 15, 2023 → off Feb 1, 2025),
  which is what applicants' data points show (Chase doesn't publish the rule).
- **Card numbers** are stored, not recomputed, so adding a forgotten old card never
  renumbers the others. New cards and product changes get the next free number.
- **Card-year credits and annual fee dates** follow the account's approval anniversary.

UI display helpers live in `app/lib/presentation/`, shared card identity/status rendering
in `app/components/CardDetails.tsx`, and generic UI primitives in `app/components/ui.tsx`.

All business logic is plain TypeScript in `app/lib/core/` with no framework imports, so
a future mobile app can share it.

## Set up your own copy

Cardfolio is meant to be self-hosted: each household runs its own copy on free tiers of
[Supabase](https://supabase.com) (sign-in and database) and [Vercel](https://vercel.com)
(the website). One copy holds one household; invite the other people in it from Settings.
You'll need Node.js `>=22.13.0` and about half an hour.

### 1. Get the code

Fork this repository on GitHub (Vercel deploys from your fork), then:

```bash
git clone https://github.com/<you>/cardfolio.git
cd cardfolio
npm install
```

### 2. Create the Supabase project

1. Create a project at [supabase.com](https://supabase.com/dashboard).
2. Create the tables by running every file in `supabase/migrations/` **in filename order**:
   either paste each one into the SQL editor and run it, or use the Supabase CLI:
   ```bash
   npx supabase login
   npx supabase link --project-ref <your-project-ref>
   npx supabase db push
   ```
   This creates one household and four example review rules (see Settings → Review rules).
3. **Authentication → URL Configuration**: set the Site URL to `http://localhost:3000` for
   now and add `http://localhost:3000/**` to the redirect URLs. You'll add your Vercel URL
   in step 5.
4. **Authentication → Emails → Magic Link**: include `{{ .Token }}` so sign-in emails carry
   a 6-digit code (see [Signing in](#signing-in) for a template).
5. Supabase's built-in email sender only sends a few emails an hour. That's enough to try
   Cardfolio, but for everyday use set up custom SMTP under **Authentication → Emails →
   SMTP Settings** (any provider works, for example Resend or a Gmail app password).

### 3. Configure and run locally

Copy `.env.example` to `.env.local` and fill in:

| Variable | Where to find it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The publishable (anon) key on the same page |
| `SUPABASE_SERVICE_ROLE_KEY` | The secret (service_role) key. Server-only; never share it. |
| `CARDFOLIO_OWNER_EMAIL` | Your email. The first sign-in with it becomes the household owner. |

The other variables are optional (notifications, Google Sheet copy); leave them blank.

```bash
npm run dev
```

Open http://localhost:3000 and sign in with the owner email.

### 4. Add your cards

The empty page walks you through it:

1. **Add a cardholder** for each person who holds cards. Initials label each card
   (csp AD1 is that person's first Sapphire Preferred); change them in Settings.
2. **+ Add card** for each card, open or closed. Pick a card type or choose
   "+ New card type…" to create one. Upgrades and downgrades go on the card itself
   ("Change product") so the history stays on one account.
3. In **Settings → Card types and credits**, add each card type's statement credits (amount
   and how often it resets) to track them on the Credits tab. A monthly credit worth more in
   one month (Uber Cash: $35 in December) takes that month's amount in the select under it;
   "Extra bank words" adds phrases the bank uses for the credit (see Credit suggestions).
4. The example review rules match card types by short name (`biz plat`, `biz gold`, `cic`,
   `redcard`); the annual fee review works for any card with a fee. Turn off the ones you
   don't need in Settings.
5. **Settings → Who can sign in**: invite anyone else in the household by email.

### 5. Deploy to Vercel

1. In Vercel, **Add New → Project** and import your fork. The defaults work.
2. Add the environment variables from `.env.local` (Production and Preview), then deploy.
3. Back in Supabase **Authentication → URL Configuration**, set the Site URL to your Vercel
   URL (for example `https://cardfolio-you.vercel.app`) and add `https://<that-url>/**` to
   the redirect URLs.

Every push to `main` then redeploys. On a phone, open the site and use **Add to Home
Screen** to install it like an app.

### 6. Optional extras

- [Reminders](#reminders): push notifications for ending credits, bonus deadlines and reviews.
- [Google Sheet copy](#google-sheet-copy-optional): a read-only spreadsheet kept in sync.
- [Importing a Google Sheet](#importing-a-google-sheet-optional): bulk-load an existing tracker.

The browser signs in with a Supabase magic link and then reads and writes the tables
directly; row-level security limits every query to the signed-in member's household.
The server (`/api/session`) only confirms membership, accepts invitations and sends
invites. The secret key is server-only.

## Importing a Google Sheet (optional)

Most people should add cards by hand (above). The importer exists to move the original
owner's spreadsheet into Cardfolio, and reads that sheet's layout: a tracker tab with
columns for who, card short name (`csr`), number, applied, approved, how opened, offer,
annual fee, bonus earned, closed and how closed; and a credits tab with card, credit,
amount, frequency and a used count like `7/8`. Short names it knows are listed in
`PRODUCT_CATALOG` in `app/lib/core/sheet-import.ts`. If your sheet is laid out differently,
adapt that file or add cards by hand.

`tests/fixtures/sample-sheet.json` is a made-up household in the same layout, used by the tests.
Keep your own exports out of the repo.

```bash
npm run db:import-sheet -- --snapshot my-sheet.json > import.sql
# or, from fresh CSV downloads of each tab (File → Download → CSV):
npm run db:import-sheet -- --tracker tracker.csv --credits credits.csv > import.sql
```

Then run `import.sql` in the Supabase SQL editor. The script prints notes about anything
it had to interpret (for example "downgraded to biz green" with no Biz Green row).
It refuses to run if Cardfolio already has accounts; add `--replace` to overwrite them.
Delete `import.sql` afterwards.

How the importer reads the sheet:

- A row whose "opened how" is `downgraded` or `upgraded` continues the account whose
  "closed how" says `downgraded to …` / `upgraded to …` on the same date (within two
  weeks), for the same person.
- "downgraded to X" with no row for X keeps the account open as X.
- Credit counts like `7/8` or `h2 4/9` become ticked boxes on the oldest cards; when the
  sheet counts fewer cards than are eligible, cards that were already closed or changed
  (then the newest) are marked not enrolled. Check these once after importing.

## Churning tab (optional)

A private, searchable copy of the last year of r/churning. `/api/cron/churning` runs hourly
(`vercel.json`) and reads Reddit's official API: new posts, threads that are due (active ones
hourly, old ones monthly or when their comment count goes up), and once a day every stored item
again, so edits and deletions are followed. Each run stops after about four minutes and the next
one continues, so the first load takes several hours. Without the keys below it does nothing.

1. At reddit.com/prefs/apps use a "script" app. In Vercel add `REDDIT_CLIENT_ID`,
   `REDDIT_CLIENT_SECRET` and `REDDIT_USER_AGENT` (Production), then redeploy.
2. The Churning tab shows how much is stored and when the last complete update was.

The data sits in the `churning` schema, closed to every API role. The server uses the
`public.churning_*` functions, which only `service_role` can run; every signed-in household
member can search through `/api/churning`. Agents use the Supabase connector:

```sql
select * from churning.search('ink "lifetime language"', days => 90);
select * from churning.thread('t1_abc123');
select value from churning.meta where key = 'updated';
```

## Reminders

Settings → Notifications turns on notifications for the device you're using (each phone or
browser is turned on separately). A daily job (`vercel.json`, 13:00 UTC ≈ 9am Eastern)
notifies when a tracked credit is 7 days, 2 days or 0 days from the end of its period, when
a welcome bonus deadline is 30, 14 or 3 days away, and on the first day a review rule
matches. Mondays send a summary of everything due. On iPhone, add the site to the home
screen and turn reminders on from there (iOS only allows notifications for home-screen apps).

Needs `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` and `CRON_SECRET`
(see `.env.example`). The time zone defaults to America/New_York (`REMINDER_TIME_ZONE`); it also
sets "today" for the Google Sheet export and the daily balance snapshots.

## Signing in

The sign-in email contains a link and a 6-digit code. Typing the code signs in the exact
browser or home-screen app it's typed into; sessions then last until you sign out. For the
code to appear, the Supabase **Magic Link** email template (Authentication → Emails) must
include `{{ .Token }}`, for example:

```html
<h2>Sign in to Cardfolio</h2>
<p>Your code: <strong>{{ .Token }}</strong></p>
<p>Or <a href="{{ .ConfirmationURL }}">tap here to sign in</a>.</p>
```

## Card last digits from 1Password (optional)

`scripts/1password-last-digits.sh` uses the 1Password CLI to print each saved card's title
and last 4 digits (5 for Amex) as CSV. The trimming happens locally; it never prints full
numbers, CVVs, expiry dates or cardholder names.

## Bank connections through Plaid (optional)

Settings → Bank connections connects bank logins with Plaid Link (pick whose login it is
first) and links each card Plaid finds to a Cardfolio card. Matching is automatic when exactly
one of that person's open cards has the same card type and ends in Plaid's last digits (the
account's earlier digits count too, since Amex keeps the number through a downgrade); the rest
are picked from a dropdown. Synced data fills the Transactions, Cash flow, Investments and Accounts tabs.

How a sync works (`db/plaid-sync.ts`):

- **When**: right after a login is connected or reconnected (balances, transactions that are
  ready, card statements, holdings), on "Sync now" in Settings (`POST /api/plaid/sync`), when
  Plaid sends a webhook (`/api/plaid/webhook`, if `PLAID_WEBHOOK_URL` is set), and every day
  at 10:00 UTC (`/api/cron/sync` in `vercel.json`).
- **What**: accounts and balances from `/accounts/get` (Plaid's cached balances; the paid
  `/accounts/balance/get` isn't used), then only the products the login has: transactions via
  `/transactions/sync` (cursor saved only after a complete pass; restarts if Plaid's data
  changes mid-pass), card statement details via `/liabilities/get`, holdings via
  `/investments/holdings/get` and 24 months of `/investments/transactions/get` (stored ones in
  that window Plaid no longer returns, e.g. cancelled, are deleted). A product the bank doesn't
  offer is skipped; a login error marks the connection "Needs reconnecting".
- **Categories**: a new transaction gets the first matching household rule, else the
  category mapped from Plaid's personal finance category. Later syncs never change a
  category someone picked by hand, and a posted transaction keeps the notes and category of
  the pending one it replaces.
- **Transfers**: after each transactions sync, `db/transfers.ts` pairs money out of one
  household account with the same amount coming into another within 5 days, when both look
  like a payment or transfer (a transfer category, Plaid's TRANSFER_IN/OUT or LOAN_PAYMENTS, or
  words like "payment", "autopay", "transfer", "thank you"), and links both rows
  (`app/lib/core/transfers.ts`, `cardfolio_link_transfers`). Linked rows never count in cash
  flow. A payment whose other side isn't connected keeps its category (e.g. Credit card payments).
- **Snapshots**: every sync writes today's balance for each account; the daily job also
  carries manual accounts forward, so net worth history has a point per day.
- **Disconnecting** (Settings → Bank connections → Disconnect) removes the login at Plaid
  (which stops billing) but keeps its accounts, transactions, investment transactions and
  balance history (`cardfolio_disconnect_plaid_item`). The login leaves Settings and is never
  synced again; its accounts lose their live balance, holdings and card due dates, and a zero
  snapshot that day ends them in net worth history. Connecting the same login again (same bank,
  last digits and account type) continues those accounts, keeping their card links, owners,
  rules and history older than the 730 days the new login pulls again.

What a linked card adds to Cards and Credits (`app/lib/core/card-plaid.ts`; an unlinked card
looks as before):

- **Payments**: the balance and statement ("$1,234 due Nov 20") in the card row, tile and
  drawer. A To do item (and a push reminder 3 days before and on the day) when a statement
  balance is due within 5 days and payments since the statement date (Liabilities' last
  payment or "payment"/"autopay" transactions) don't cover it; "Overdue" when the bank says so
  (reminded daily).
- **Bonus spend**: posted purchases on the card from approval through the deadline, shown on
  the bonus tag and To do item ("$3,210 of $5,000 spent, 48 days left"). Pending purchases are
  shown separately; fees, interest, cash advances and transfers are left out; refunds and
  statement credits aren't subtracted. A note warns when Plaid's transactions for the card
  start more than 14 days after approval or Plaid is still loading history.
- **Credit suggestions**: a posted money-in transaction whose merchant or description matches
  one of the card's tracked credits ("AMEX Resy Credit" → Resy), dated in the credit's current
  period and at most 2.5× its amount, shows under "From your bank" on Credits and in the drawer
  with Record (saves the use with `source = 'plaid'`, dated the posting) or Dismiss. Keywords
  come from a short alias list (Uber vs Uber One, airline, digital entertainment, Fine Hotels,
  CLEAR, Walmart+…) or the credit's own name without generic words, plus any "Extra bank
  words" set on the credit in Settings (added to those, never replacing them). Nothing is
  recorded without a tap. Dismissals are shared by the household (`credit_dismissals`); a
  browser's older list (localStorage) is moved there on its first load.
  A posting in the first 14 days of a period whose credit was marked used by hand last period,
  and not yet covered by what posted then, is last period's (it confirms that use and isn't
  suggested). If last period wasn't used at all, it's suggested for the current period.
- **Credit confirmations**: a credit checked off by hand on a linked card is checked against
  the statement credits the bank posted in that period (the same matching as suggestions).
  The credit's box shows whether the bank confirmed it (and how much it credited), is still
  waiting (marked under 10 days ago), or never posted; a credit that never posted shows in
  To do ("CHECK") until it posts or is dismissed. The previous period is checked too for 14
  days after it ends, so a credit marked used on Nov 30 and credited Dec 2 is confirmed (and a
  missing one stays in To do until Dec 14). A use without a date (from the sheet import)
  counts as marked on the period's first day; undated imported uses never become To do checks
  (the sheet only said "used", so the grid shows the bank's answer and nothing more).
- **Annual fees**: the latest "ANNUAL FEE"/"MEMBERSHIP FEE" charge in the last ~13 months
  (and a matching refund) in the drawer and on the keep-or-close review ("fee posted Oct 3:
  $695").

1. Sign up at [dashboard.plaid.com](https://dashboard.plaid.com). A new team gets the free
   Trial plan (real banks, 10 connections for good).
2. From Developers → Keys, set these in Vercel:
   - `PLAID_CLIENT_ID`
   - `PLAID_SANDBOX_SECRET`: the Sandbox secret (Plaid's fake banks)
   - `PLAID_SECRET`: the Production secret (real banks)
   - `PLAID_ENV`: `sandbox` or `production`, which of the two to use
   - `PLAID_TOKEN_KEY`: `openssl rand -base64 32`. Encrypts Plaid access tokens in the
     database; changing it means reconnecting every bank.
   - `PLAID_WEBHOOK_URL` (optional): `https://<your-site>/api/plaid/webhook`. Plaid then
     tells Cardfolio when new transactions or holdings are ready, so they arrive within
     minutes instead of at the next daily sync. New logins get it at Link; existing ones are
     switched to it on their next sync. Webhooks are verified with Plaid's signed
     `Plaid-Verification` header.
   - `CRON_SECRET` (see Reminders) also protects the daily sync.
3. Redeploy. In Sandbox, connect "First Platypus Bank" with `user_good` / `pass_good`.

## Google Sheet copy (optional)

Cardfolio can overwrite the `tracker`, `credits` and `stats` tabs of a separate
spreadsheet a few seconds after every change, and on demand from Settings. Don't point it
at a sheet with other tabs you edit by hand.

1. In Google Cloud, create a project, enable the **Google Sheets API**, and create a
   **service account** with a JSON key.
2. Create an empty spreadsheet and share it (Editor) with the service account's email.
3. Set these environment variables in Vercel:
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL`: the service account's email
   - `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`: the key's `private_key` value (keep the `\n`s)
   - `CARDFOLIO_EXPORT_SPREADSHEET_ID`: the ID from the spreadsheet URL

Settings also has CSV downloads of the same three tables.

## Commands

- `npm run dev`: local development
- `npm run build`: production build
- `npm test`: unit tests for the portfolio logic (runs against the sheet snapshot)
- `npm run lint`: lint the source
- `npm run check`: lint, type-check, test and build
- `npm run db:import-sheet`: generate the sheet import SQL
