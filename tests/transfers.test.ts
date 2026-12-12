import assert from "node:assert/strict";
import test from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cashFlowBreakdown, cashFlowByMonth, cashFlowSide } from "../app/lib/core/finance.ts";
import { looksLikeTransfer, matchTransfers, transferCandidateFilter, type TransferCandidate } from "../app/lib/core/transfers.ts";
import { linkTransfers } from "../db/transfers.ts";

const CHECKING = 1;
const AMEX = 2;
const CHASE = 3;

let nextId = 1;
const txn = (extra: Partial<TransferCandidate> & Pick<TransferCandidate, "plaidAccountId" | "date" | "amountCents" | "name">): TransferCandidate => ({
  id: nextId++, merchantName: null, pending: false, plaidPrimary: null, categoryKind: null, transferId: null, transferDismissed: false, ...extra,
});

test("a checking card payment pairs with the card's autopay credit a few days later", () => {
  const out = txn({ plaidAccountId: CHECKING, date: "2026-11-03", amountCents: -125_000, name: "AMEX EPAYMENT ACH PMT" });
  const into = txn({ plaidAccountId: AMEX, date: "2026-11-05", amountCents: 125_000, name: "AUTOPAY PAYMENT - THANK YOU" });
  const coffee = txn({ plaidAccountId: AMEX, date: "2026-11-04", amountCents: -450, name: "STARBUCKS" });
  assert.deepEqual(matchTransfers([coffee, into, out]), [{ outId: out.id, inId: into.id }]);
});

test("transfers need the same amount, another account, posted rows and dates within the window", () => {
  const out = txn({ plaidAccountId: CHECKING, date: "2026-11-03", amountCents: -5_000, name: "PAYMENT TO CHASE CARD" });
  const sameAccount = txn({ plaidAccountId: CHECKING, date: "2026-11-03", amountCents: 5_000, name: "ONLINE TRANSFER" });
  const otherAmount = txn({ plaidAccountId: CHASE, date: "2026-11-03", amountCents: 5_001, name: "PAYMENT THANK YOU" });
  const pending = txn({ plaidAccountId: CHASE, date: "2026-11-03", amountCents: 5_000, name: "PAYMENT THANK YOU", pending: true });
  const late = txn({ plaidAccountId: CHASE, date: "2026-11-09", amountCents: 5_000, name: "PAYMENT THANK YOU" });
  assert.deepEqual(matchTransfers([out, sameAccount, otherAmount, pending, late]), []);
  const inWindow = txn({ plaidAccountId: CHASE, date: "2026-11-08", amountCents: 5_000, name: "PAYMENT THANK YOU" });
  assert.deepEqual(matchTransfers([out, inWindow]), [{ outId: out.id, inId: inWindow.id }], "five days apart still counts");
});

test("a purchase and an equal refund on two cards aren't a transfer", () => {
  const purchase = txn({ plaidAccountId: AMEX, date: "2026-11-03", amountCents: -2_999, name: "AMAZON MKTPL", plaidPrimary: "GENERAL_MERCHANDISE" });
  const refund = txn({ plaidAccountId: CHASE, date: "2026-11-04", amountCents: 2_999, name: "AMAZON REFUND", plaidPrimary: "GENERAL_MERCHANDISE" });
  assert.deepEqual(matchTransfers([purchase, refund]), []);
  // Both sides must look like a transfer, not just one.
  const payment = { ...purchase, id: nextId++, name: "PAYMENT" };
  assert.deepEqual(matchTransfers([payment, refund]), []);
});

test("already linked and unlinked-by-hand transactions are left alone", () => {
  const out = txn({ plaidAccountId: CHECKING, date: "2026-11-03", amountCents: -5_000, name: "TRANSFER TO SAVINGS" });
  const linked = txn({ plaidAccountId: AMEX, date: "2026-11-03", amountCents: 5_000, name: "TRANSFER FROM CHECKING", transferId: 999 });
  const dismissed = txn({ plaidAccountId: CHASE, date: "2026-11-03", amountCents: 5_000, name: "TRANSFER FROM CHECKING", transferDismissed: true });
  assert.deepEqual(matchTransfers([out, linked, dismissed]), []);
});

test("with two payments of the same amount, the closest dates pair up and each row is used once", () => {
  const first = txn({ plaidAccountId: CHECKING, date: "2026-11-01", amountCents: -10_000, name: "CARD PAYMENT" });
  const second = txn({ plaidAccountId: CHECKING, date: "2026-11-04", amountCents: -10_000, name: "CARD PAYMENT" });
  const firstIn = txn({ plaidAccountId: AMEX, date: "2026-11-02", amountCents: 10_000, name: "PAYMENT RECEIVED - THANK YOU" });
  const secondIn = txn({ plaidAccountId: CHASE, date: "2026-11-05", amountCents: 10_000, name: "Payment Thank You-Mobile" });
  const expected = [{ outId: first.id, inId: firstIn.id }, { outId: second.id, inId: secondIn.id }];
  assert.deepEqual(matchTransfers([first, second, firstIn, secondIn]), expected);
  assert.deepEqual(matchTransfers([secondIn, firstIn, second, first]), expected, "the input order doesn't matter");
  // Equally close: the money-in posting on or after the money-out wins over one posting before it.
  const out = txn({ plaidAccountId: CHECKING, date: "2026-11-10", amountCents: -7_500, name: "XFER TO CARD" });
  const before = txn({ plaidAccountId: AMEX, date: "2026-11-09", amountCents: 7_500, name: "PAYMENT" });
  const after = txn({ plaidAccountId: CHASE, date: "2026-11-11", amountCents: 7_500, name: "PAYMENT" });
  assert.deepEqual(matchTransfers([before, after, out]), [{ outId: out.id, inId: after.id }]);
});

test("a transfer category or Plaid's transfer category marks a side even without a keyword", () => {
  assert.equal(looksLikeTransfer({ name: "CHASE CREDIT CRD EPAY", merchantName: null, plaidPrimary: "LOAN_PAYMENTS", categoryKind: null }), true);
  assert.equal(looksLikeTransfer({ name: "ONLINE BANKING 1234", merchantName: null, plaidPrimary: null, categoryKind: "transfer" }), true);
  assert.equal(looksLikeTransfer({ name: "AUTOPAY PAYMENT - THANK YOU", merchantName: null, plaidPrimary: null, categoryKind: null }), true);
  assert.equal(looksLikeTransfer({ name: "WHOLE FOODS", merchantName: "Whole Foods", plaidPrimary: "FOOD_AND_DRINK", categoryKind: "expense" }), false);
});

test("the database read is narrowed to transfer-looking rows", () => {
  const filter = transferCandidateFilter([31, 32]);
  assert.ok(filter.startsWith("category_id.in.(31,32),plaid_category_primary.in.(TRANSFER_IN,TRANSFER_OUT,LOAN_PAYMENTS),"));
  assert.ok(filter.includes('name.ilike."%thank you%"'));
  assert.ok(filter.includes('merchant_name.ilike."%autopay%"'));
  assert.ok(!transferCandidateFilter([]).includes("category_id"));
  assert.throws(() => transferCandidateFilter([1.5]));
});

test("linked transfers never count in cash flow, whatever their category", () => {
  const kinds = new Map([[5, "expense" as const], [6, "income" as const]]);
  assert.equal(cashFlowSide({ amountCents: -5_000, categoryId: 5, excluded: false, transferId: 9 }, kinds), null);
  assert.equal(cashFlowSide({ amountCents: 5_000, categoryId: null, excluded: false, transferId: 9 }, kinds), null);
  assert.equal(cashFlowSide({ amountCents: 5_000, categoryId: null, excluded: false, transferId: null }, kinds), "income", "an unlinked one still counts by its category");
  const rows = [
    { date: "2026-11-03", amountCents: -5_000, categoryId: null, excluded: false, transferId: 2 },
    { date: "2026-11-05", amountCents: 5_000, categoryId: null, excluded: false, transferId: 1 },
    { date: "2026-11-06", amountCents: -1_000, categoryId: 5, excluded: false, transferId: null },
  ];
  const categories = [{ id: 5, kind: "expense" as const }];
  assert.deepEqual(cashFlowByMonth(rows, categories), [{ month: "2026-11", incomeCents: 0, expenseCents: 1_000, netCents: -1_000 }]);
  assert.equal(cashFlowBreakdown(rows, categories).incomeCents, 0);
});

test("the sync links the matched pairs in one database call", async () => {
  const calls: { table?: string; rpc?: string; args?: unknown; filters: string[] }[] = [];
  const rows = [
    { id: 10, plaid_account_id: CHECKING, date: "2026-11-03", amount_cents: -5_000, name: "PAYMENT TO AMEX", merchant_name: null, pending: false, plaid_category_primary: null, category_id: null },
    { id: 11, plaid_account_id: AMEX, date: "2026-11-04", amount_cents: 5_000, name: "AUTOPAY PAYMENT - THANK YOU", merchant_name: null, pending: false, plaid_category_primary: null, category_id: 7 },
  ];
  const db = {
    from(table: string) {
      const call = { table, filters: [] as string[] };
      calls.push(call);
      const builder: Record<string, unknown> = new Proxy({}, {
        get(_target, key) {
          if (key === "then") {
            const data = table === "categories" ? [{ id: 7, kind: "transfer" }] : rows;
            return (resolve: (value: unknown) => void) => resolve({ data, error: null });
          }
          return (...args: unknown[]) => { call.filters.push(`${String(key)}(${args.map((arg) => JSON.stringify(arg)).join(",")})`); return builder; };
        },
      });
      return builder;
    },
    async rpc(name: string, args: unknown) { calls.push({ rpc: name, args, filters: [] }); return { data: 1, error: null }; },
  };
  const linked = await linkTransfers({ db: db as unknown as SupabaseClient, householdId: "h" });
  assert.equal(linked, 1);
  const read = calls.find((call) => call.table === "transactions")!;
  assert.ok(read.filters.includes('is("transfer_transaction_id",null)'));
  assert.ok(read.filters.includes('eq("transfer_dismissed",false)'));
  assert.ok(read.filters.some((filter) => filter.startsWith('or("category_id.in.(7),')));
  assert.deepEqual(calls.at(-1), { rpc: "cardfolio_link_transfers", args: { p_household: "h", p_pairs: [[10, 11]] }, filters: [] });
});
