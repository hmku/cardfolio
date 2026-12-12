import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cashFlowPeriodRanges, manualNetWorthCents, netWorthCents, planTransactionWrites, ruleForMerchant, transactionsForRule, type PlaidTransaction, type RuleLike, type StoredRuleTarget } from "../app/lib/core/finance.ts";
import { applyRuleToExisting, containsPattern, countTransactions, deleteCategory, loadAllTransactions, loadCardPlaidData, transactionPatchValues, unlinkTransfer } from "../app/lib/finance-data.ts";

const categories = [
  { id: 3, kind: "expense" as const, plaidCategories: ["FOOD_AND_DRINK"] },
  { id: 7, kind: "expense" as const, plaidCategories: ["TRANSPORTATION"] },
];

const rule = (id: number, matchText: string, categoryId: number, extra: Partial<RuleLike> = {}): RuleLike => ({ id, matchText, matchField: "any", plaidAccountId: null, categoryId, setExcluded: null, ...extra });

const stored = (id: number, name: string, merchantName: string | null, extra: Partial<StoredRuleTarget> = {}): StoredRuleTarget => ({
  id, name, merchantName, plaidAccountId: 1, categoryId: null, categorySource: null, excluded: false, ...extra,
});

test("applying a rule to stored transactions leaves a more specific rule's matches alone", () => {
  const eats = rule(1, "uber eats", 3);
  const uber = rule(2, "uber", 7);
  const transactions = [
    stored(10, "UBER EATS 123", "Uber Eats", { categoryId: 3, categorySource: "rule" }),
    stored(11, "UBER TRIP", "Uber"),
    stored(12, "UBER TRIP", "Uber", { categoryId: 3, categorySource: "manual" }),
    stored(13, "UBER TRIP 2", "Uber", { categoryId: 7, categorySource: "rule" }),
    stored(14, "UBER TRIP 3", "Uber", { categoryId: 3, categorySource: "plaid" }),
  ];
  assert.deepEqual(transactionsForRule(uber, [eats, uber], transactions), [11, 14], "skips the longer rule's, manual and unchanged ones");
  // An account-specific rule wins over a general one, even with shorter text.
  const mine = rule(3, "ub", 3, { plaidAccountId: 1 });
  assert.deepEqual(transactionsForRule(uber, [eats, uber, mine], transactions), []);
  // The rule passed in (just edited) replaces its stale copy in the list.
  assert.deepEqual(transactionsForRule({ ...uber, setExcluded: true }, [eats, uber], transactions), [11, 13, 14]);
});

test("a hand-cleared category stays cleared through later syncs", () => {
  const tx: PlaidTransaction = { transaction_id: "t", account_id: "a", date: "2026-11-01", amount: 5, name: "UBER", merchant_name: "Uber", personal_finance_category: { primary: "TRANSPORTATION" } };
  const plan = planTransactionWrites({
    householdId: "h", added: [], modified: [tx], removed: [],
    accountIds: new Map([["a", 1]]),
    existing: new Map([["t", { plaidTransactionId: "t", categoryId: null, categorySource: "manual" as const, notes: null, excluded: false, reviewed: false }]]),
    categories, rules: [rule(1, "uber", 7)],
  });
  assert.deepEqual([plan.upserts[0].category_id, plan.upserts[0].category_source], [null, "manual"]);
});

test("ilike patterns escape wildcards, including PostgREST's *", () => {
  assert.equal(containsPattern("  Coffee "), "%coffee%");
  assert.equal(containsPattern("50%_off\\"), "%50\\%\\_off\\\\%");
  assert.equal(containsPattern("a*b"), "%a_b%", "* can't be escaped for PostgREST, so it matches one character");
});

test("the drawer's existing rule for a merchant is the account's own one when there is one", () => {
  const general = rule(1, "Uber", 7, { matchField: "merchant" });
  const mine = rule(2, "uber ", 3, { matchField: "merchant", plaidAccountId: 5 });
  const other = rule(3, "Uber", 3, { matchField: "merchant", plaidAccountId: 6 });
  // Picking the general rule here would offer to re-file Uber on every account.
  assert.equal(ruleForMerchant([general, mine, other], "Uber", "merchant", 5)?.id, 2);
  assert.equal(ruleForMerchant([general, mine, other], "Uber", "merchant", 7)?.id, 1);
  assert.equal(ruleForMerchant([general], "Uber", "name", 5), null, "another field");
  assert.equal(ruleForMerchant([general], "Uber Eats", "merchant", 5), null, "not an exact match");
});

test("12 months compared once the month is over cover 12 whole months, Feb 29 included", () => {
  assert.deepEqual(cashFlowPeriodRanges("12m", "2029-02-28").previousRange, { from: "2027-03-01", to: "2028-02-29" });
  assert.deepEqual(cashFlowPeriodRanges("12m", "2029-02-27").previousRange, { from: "2027-03-01", to: "2028-02-27" }, "a month under way: the same day a year before");
});

test("net worth signs: debts count negative", () => {
  assert.equal(netWorthCents("credit", 500), -500);
  assert.equal(netWorthCents("depository", 500), 500);
  assert.equal(manualNetWorthCents({ liability: true, balanceCents: 500 }), -500);
  assert.equal(manualNetWorthCents({ liability: true, balanceCents: 0 }), 0);
  assert.equal(manualNetWorthCents({ liability: false, balanceCents: 500 }), 500);
});

/** A stand-in for the Supabase client: records each request and answers from `answer(table, calls)`. */
function fakeDb(answer: (table: string, calls: string[]) => { data: unknown; error: { message: string } | null }) {
  const requests: { table: string; calls: string[] }[] = [];
  const db = {
    from(table: string) {
      const request = { table, calls: [] as string[] };
      requests.push(request);
      const builder: Record<string, unknown> = new Proxy({}, {
        get(_target, key) {
          if (key === "then") return (resolve: (value: unknown) => void) => resolve(answer(table, request.calls));
          return (...args: unknown[]) => { request.calls.push(`${String(key)}(${args.map((arg) => JSON.stringify(arg)).join(",")})`); return builder; };
        },
      });
      return builder;
    },
  };
  return { db: db as unknown as SupabaseClient, requests };
}

test("deleting a category frees its hand-categorized transactions for rules first", async () => {
  const { db, requests } = fakeDb(() => ({ data: null, error: null }));
  await deleteCategory({ db, householdId: "h" }, 4);
  assert.deepEqual(requests.map((request) => request.table), ["transactions", "categories"]);
  assert.deepEqual(requests[0].calls, ['update({"category_source":null})', 'eq("household_id","h")', 'eq("category_id",4)']);
  assert.ok(requests[1].calls[0].startsWith("delete("));
});

test("card data still loads when the bank logins can't be read, and reads them once", async () => {
  const { db, requests } = fakeDb((table) => {
    if (table === "plaid_item_status") return { data: null, error: { message: "permission denied" } };
    if (table === "plaid_accounts") return { data: [{ id: 1, item_id: 9, name: "Card", type: "credit", account_id: 42, current_balance_cents: 1000 }], error: null };
    return { data: [], error: null };
  });
  const data = await loadCardPlaidData({ db, householdId: "h" }, { today: "2026-12-12" });
  assert.deepEqual(data.cards.map((card) => [card.accountId, card.currentCents, card.historyComplete]), [[42, 1000, null]]);
  assert.equal(requests.filter((request) => request.table === "plaid_item_status").length, 1);
});

test("choosing a category marks the transaction reviewed, for one or many", () => {
  assert.deepEqual(transactionPatchValues({ categoryId: 4 }), { category_id: 4, category_source: "manual", reviewed: true });
  assert.deepEqual(transactionPatchValues({ categoryId: null }), { category_id: null, category_source: "manual", reviewed: true }, "Uncategorized is a choice too");
  assert.deepEqual(transactionPatchValues({ categoryId: 4, reviewed: false }), { category_id: 4, category_source: "manual", reviewed: false }, "an explicit flag wins");
  assert.deepEqual(transactionPatchValues({ notes: " hi ", excluded: true }), { notes: "hi", excluded: true }, "other edits leave it");
});

test("applying a rule to past transactions runs in the database", async () => {
  const calls: unknown[] = [];
  const db = { rpc: async (name: string, args: unknown) => { calls.push([name, args]); return { data: 7, error: null }; } };
  assert.equal(await applyRuleToExisting({ db: db as unknown as SupabaseClient, householdId: "h" }, { id: 12 }), 7);
  assert.deepEqual(calls, [["cardfolio_apply_rule", { p_rule: 12 }]]);
  const failing = { rpc: async () => ({ data: null, error: { message: "permission denied" } }) };
  await assert.rejects(applyRuleToExisting({ db: failing as unknown as SupabaseClient, householdId: "h" }, { id: 12 }), /Couldn't apply the rule: permission denied/);
});

test("the review count uses the list's filters without paging", async () => {
  const { db, requests } = fakeDb(() => ({ data: null, error: null, count: 12 }) as never);
  const count = await countTransactions({ db, householdId: "h" }, { search: "uber", includeExcluded: false, unreviewedOnly: true, before: { date: "2026-11-01", id: 5 } });
  assert.equal(count, 12);
  const calls = requests[0].calls;
  assert.equal(calls[0], 'select("id",{"count":"exact","head":true})');
  assert.ok(calls.includes('ilike("search_text","%uber%")'));
  assert.ok(calls.includes('eq("excluded",false)'));
  assert.ok(calls.includes('eq("reviewed",false)'));
  assert.ok(!calls.some((call) => call.startsWith("or(")), "no keyset cursor");
});

test("the CSV export pages through every matching transaction", async () => {
  const row = (id: number, date: string) => ({ id, plaid_account_id: 1, plaid_transaction_id: `t${id}`, date, amount_cents: -100, name: "X", excluded: false, reviewed: false, transfer_transaction_id: null });
  const pages = [
    Array.from({ length: 1001 }, (_, index) => row(5000 - index, "2026-11-02")),
    [row(10, "2026-10-01")],
  ];
  const { db, requests } = fakeDb(() => ({ data: pages.shift() ?? [], error: null }));
  const all = await loadAllTransactions({ db, householdId: "h" }, { includeExcluded: false });
  assert.equal(all.length, 1001);
  assert.equal(requests.length, 2);
  assert.ok(requests[1].calls.includes('or("date.lt.2026-11-02,and(date.eq.2026-11-02,id.lt.4001)")'), "the next page starts after the last row");
});

test("unlinking a transfer clears both sides in one update and keeps them unlinked", async () => {
  const { db, requests } = fakeDb(() => ({ data: null, error: null }));
  await unlinkTransfer({ db, householdId: "h" }, { id: 3, transferId: 4 });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].calls, ['update({"transfer_transaction_id":null,"transfer_dismissed":true})', 'eq("household_id","h")', 'in("id",[3,4])']);
});
