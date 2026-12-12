import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { updateAccount, type AccountDraft } from "../app/lib/data.ts";
import { loadCardPlaidData, type BankLogin } from "../app/lib/finance-data.ts";
import { staleInvestmentTransactions } from "../app/lib/core/investments.ts";
import { planAccountTakeover } from "../app/lib/core/plaid.ts";
import { inviteMember, isMember, type HouseholdContext } from "../db/storage.ts";

type Answer = { data: unknown; error: { message: string } | null };

/** A Supabase client stand-in that records each table (or rpc) request and its builder calls. */
function fakeDb(answer: (table: string, calls: string[]) => Answer) {
  const requests: { table: string; calls: string[] }[] = [];
  const start = (table: string, first?: string) => {
    const request = { table, calls: first ? [first] : [] as string[] };
    requests.push(request);
    const builder: Record<string, unknown> = new Proxy({}, {
      get(_target, key) {
        if (key === "then") return (resolve: (value: unknown) => void) => resolve(answer(table, request.calls));
        return (...args: unknown[]) => { request.calls.push(`${String(key)}(${args.map((arg) => JSON.stringify(arg)).join(",")})`); return builder; };
      },
    });
    return builder;
  };
  const db = {
    from: (table: string) => start(table),
    rpc: (name: string, args: unknown) => start(`rpc:${name}`, JSON.stringify(args)),
  };
  return { db: db as unknown as SupabaseClient, requests };
}

test("editing a card is one database call (cardfolio_update_account)", async () => {
  const { db, requests } = fakeDb(() => ({ data: null, error: null }));
  const draft: AccountDraft = {
    personId: 2, productId: 5, number: null, last4: "1234", appliedOn: "2026-01-02", approvedOn: "2026-01-05", openedVia: "applied",
    status: "open", closedOn: null, annualFeeCents: 69500, bonus: null, bonusEarned: false, note: " hi ",
  };
  const account = { id: 9, personId: 1, appliedOn: "2026-01-02", approvedOn: "2026-01-05", openedVia: "applied" as const, status: "open" as const, closedOn: null, bonus: null, bonusEarned: false, note: null };
  const current = { id: 40, accountId: 9, personId: 1, productId: 5, number: 3, startedOn: "2026-01-05", endedOn: null, change: "opened" as const, annualFeeCents: 69500, last4: null };
  await updateAccount({ db, householdId: "h", email: "a@b.c" }, account, current, draft);
  assert.deepEqual(requests.map((request) => request.table), ["rpc:cardfolio_update_account"]);
  const args = JSON.parse(requests[0].calls[0]);
  assert.equal(args.p_account, 9);
  assert.equal(args.p_holding, 40);
  assert.equal(args.p_product, 5);
  assert.equal(args.p_number, null);
  assert.equal(args.p_started_on, "2026-01-05");
  assert.equal(args.p_values.person_id, 2, "moving the card to another cardholder");
  assert.equal(args.p_values.note, "hi");

  const failing = fakeDb(() => ({ data: null, error: { message: "duplicate key" } }));
  await assert.rejects(updateAccount({ db: failing.db, householdId: "h", email: "a@b.c" }, account, current, draft), /Couldn't save the card: duplicate key/);
});

test("the reminder cron's card data uses the logins it's given and skips disconnected accounts", async () => {
  const { db, requests } = fakeDb((table) => {
    if (table === "plaid_accounts") {
      return {
        data: [
          { id: 1, item_id: 9, name: "Card", type: "credit", account_id: 42, current_balance_cents: 1000 },
          { id: 2, item_id: 8, name: "Old card", type: "credit", account_id: 43, current_balance_cents: null, disconnected_at: "2026-12-01T00:00:00Z" },
        ],
        error: null,
      };
    }
    return { data: [], error: null };
  });
  const login: BankLogin = { id: 9, institutionName: "Amex", status: "ok", errorCode: null, consentExpiresAt: null, lastSyncedAt: null, transactionsStatus: "HISTORICAL_UPDATE_COMPLETE", syncedProducts: [], removedAt: null };
  const data = await loadCardPlaidData({ db, householdId: "h" }, { today: "2026-12-12", logins: Promise.resolve([login]) });
  assert.deepEqual(data.cards.map((card) => [card.accountId, card.historyComplete]), [[42, true]]);
  assert.equal(requests.filter((request) => request.table === "plaid_item_status").length, 0, "the member-only view isn't read");
});

test("re-inviting someone who already signed in leaves them a member", async () => {
  assert.equal(isMember([{ email: "Sophia@Example.com " }], "sophia@example.com"), true);
  assert.equal(isMember([{ email: null }, { email: "a@b.c" }], "sophia@example.com"), false);

  const context = (members: { email: string }[]) => {
    const fake = fakeDb((table) => (table === "household_members" ? { data: members, error: null } : { data: null, error: null }));
    return { ...fake, context: { db: fake.db, householdId: "h", role: "owner", hideInvestments: false, user: { id: "u" } } as unknown as HouseholdContext };
  };
  const member = context([{ email: "sophia@example.com" }]);
  const thrown = await inviteMember(member.context, " Sophia@example.com").then(() => null, (error: unknown) => error);
  assert.ok(thrown instanceof Response);
  assert.equal(thrown.status, 409);
  assert.match(await thrown.text(), /sophia@example\.com is already a member/);
  assert.equal(member.requests.some((request) => request.table === "household_invitations"), false, "the accepted invitation isn't reset");

  const newcomer = context([{ email: "harrison@example.com" }]);
  await inviteMember(newcomer.context, "sophia@example.com");
  const upsert = newcomer.requests.find((request) => request.table === "household_invitations");
  assert.ok(upsert?.calls[0].startsWith('upsert({"household_id":"h","email":"sophia@example.com"'));
});

test("investment transactions Plaid stops returning are deleted, only inside what it answered for", () => {
  const stored = [
    { id: 1, plaidInvestmentTransactionId: "kept", plaidAccountId: 7, date: "2026-03-01" },
    { id: 2, plaidInvestmentTransactionId: "cancelled", plaidAccountId: 7, date: "2026-03-02" },
    { id: 3, plaidInvestmentTransactionId: "too-old", plaidAccountId: 7, date: "2024-12-11" },
    { id: 4, plaidInvestmentTransactionId: "other-account", plaidAccountId: 8, date: "2026-03-02" },
    { id: 5, plaidInvestmentTransactionId: "window-start", plaidAccountId: 7, date: "2024-12-12" },
  ];
  const pass = { returnedIds: new Set(["kept"]), accountIds: new Set([7]), startDate: "2024-12-12", endDate: "2026-12-12" };
  assert.deepEqual(staleInvestmentTransactions(stored, pass), [2, 5]);
  assert.deepEqual(staleInvestmentTransactions(stored, { ...pass, accountIds: new Set<number>() }), [], "no account in the answer, nothing deleted");
});

test("connecting a disconnected login again continues its kept accounts", () => {
  const kept = [
    { rowId: 70, mask: "1234", subtype: "credit card", type: "credit" },
    { rowId: 71, mask: "5678", subtype: "checking", type: "depository" },
    { rowId: 60, mask: "1234", subtype: "credit card", type: "credit" },
    { rowId: 72, mask: null, subtype: "savings", type: "depository" },
  ];
  const accounts = [
    { plaidAccountId: "new-card", mask: "1234", subtype: "credit card", type: "credit" },
    { plaidAccountId: "new-checking", mask: "5678", subtype: "savings", type: "depository" },
    { plaidAccountId: "new-savings", mask: null, subtype: "savings", type: "depository" },
    { plaidAccountId: "new-card-2", mask: "1234", subtype: "credit card", type: "credit" },
  ];
  // The most recently disconnected match first; each kept account once; other kinds and
  // accounts without digits start fresh.
  assert.deepEqual(planAccountTakeover(accounts, kept), [
    { rowId: 70, plaidAccountId: "new-card" },
    { rowId: 60, plaidAccountId: "new-card-2" },
  ]);
  assert.deepEqual(planAccountTakeover(accounts, []), []);
});
