# Notes for agents working on Cardfolio

## Keep the to-do list current

`TODO.md` is the project's to-do list. Whenever you finish, start, or discover work:

- add new follow-ups (things the owner must do, setup steps, known data guesses, ideas);
- check off finished items and move them to **Done** with the date;
- keep steps concrete enough that someone can follow them later without the chat history.

Update it in the same commit as the related change.

## This repo is public: no household data in it

Real data lives only in Supabase. Never commit card or account records, who holds which card,
account digits, balances, bank descriptions with a place or date, spreadsheet ids, or sign-in
emails, including in tests, comments, docs and commit messages. Tests use the made-up household
in `tests/fixtures/sample-sheet.json` ("Alex" and "Sam"). Private follow-ups and the test
sign-in are rows in `private.notes`, which only the Supabase connector and SQL editor can read:

```sql
select body from private.notes where key = 'todo'; -- also: 'test-login'
```

## Project basics

- Next.js app on Vercel (project `cardfolio`, team `hku-projects`), Supabase for auth and
  Postgres (project `ylrkwnqrmuxlzouziabz`). Production: https://cardfolio.harrisonku.com.
- Business logic lives in framework-free TypeScript under `app/lib/core/` and is tested in
  `tests/core.test.ts` against the made-up `tests/fixtures/sample-sheet.json`.
- The browser reads and writes Supabase directly under row-level security; server routes
  in `app/api/` handle membership, invites, push reminders and exports.
- Schema changes go in a new file in `supabase/migrations/` (never edit applied ones), each
  with its own version prefix (the Supabase CLI keys migrations by it). Since
  `20261103000101_data_finance_grants.sql`, new tables and views in `public` get no browser
  privileges by default: every migration that adds one must `grant` exactly what
  `authenticated` needs (select, and only the writes the browser makes) and nothing to `anon`,
  or the browser gets "permission denied" (42501) and realtime stops delivering its changes.
- Card names: use the short name (`shortName()` / `holdingName()`, the sheet abbreviation
  plus the holder's initials and card number, like "biz plat HK7", matching 1Password)
  wherever space is tight: tables, tags, lists, toasts, notifications. Never write "#7".
  Keep full names (`holdingName(..., true)`) for headings, dropdowns and detail views.
- Multi-step writes (new card, card edits, product change and undo, credit use) are Postgres functions
  (`cardfolio_*`, see `supabase/migrations/20260930000001_agent_api.sql`) called from
  `app/lib/data.ts`.
- Before pushing, run `npm run check` (lint, type-check, tests, build).
- Commit to `main`; Vercel deploys every push.

## Testing on production

A test member (its email is `private.notes` key `test-login`) can sign in to https://cardfolio.harrisonku.com. It sees
and can edit the household's real data, except investment accounts (`hide_investments` is set
for it): only read unless the owner asks for a change, and undo
anything you change.

1. The Claude Code environment must allow `cardfolio.harrisonku.com` and
   `ylrkwnqrmuxlzouziabz.supabase.co` (already added to the "Default" environment).
2. Playwright's Chromium must trust the egress proxy CA: install `libnss3-tools`, split
   `/root/.ccr/ca-bundle.crt` and add the Anthropic proxy CAs to `sql:$HOME/.pki/nssdb`
   with `certutil -A -t "C,,"`. Launch Chromium with `proxy: { server: process.env.HTTPS_PROXY }`.
3. Enter the email, press "Email me a sign-in code" once, keep that page open, then read the
   newest "Your Cardfolio sign-in code" email from `cardfolio@harrisonku.com` with the Gmail
   connector and type the code. Pressing send again invalidates the earlier code.
4. Live updates (Supabase realtime websockets) fail through the container proxy; that's
   expected there and not an app bug.

## Updating the household's cards as an agent

If you're asked to record a card event (new card, approval, upgrade/downgrade, closure, bonus,
credit), do it in the web app (for example with computer use) rather than writing SQL: the app
applies the card-numbering and product-history rules. Upgrades and downgrades go under the
card's "Change product", not as a new card.

## Always commit and push

After every change, commit it and push to `main` right away, without waiting to be asked.
Run `npm run check` first; if it fails, fix the problem rather than pushing a broken build.
