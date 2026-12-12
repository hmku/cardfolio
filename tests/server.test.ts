import assert from "node:assert/strict";
import test from "node:test";
import { toCsv } from "../app/lib/core/export.ts";
import { hideInvestmentCounts } from "../app/lib/core/plaid.ts";
import { isoDate } from "../app/lib/core/dates.ts";
import { errorMessage, householdToday, positiveId, readJson } from "../db/storage.ts";

const post = (body: string) => new Request("https://cardfolio.test/api", { method: "POST", body });

test("a request body that isn't a JSON object is a 400, not a server error", async () => {
  assert.deepEqual(await readJson(post('{"itemId":3}')), { itemId: 3 });
  for (const body of ["not json", "null", "[1]", "7", ""]) {
    const thrown = await readJson(post(body)).then(() => null, (error: unknown) => error);
    assert.ok(thrown instanceof Response, body);
    assert.equal(thrown.status, 400, body);
  }
});

test("row ids from a request are positive whole numbers or null", () => {
  assert.equal(positiveId(7), 7);
  assert.equal(positiveId("12"), 12);
  for (const value of [undefined, null, "", "abc", 0, -3, 1.5, NaN, "1e400", {}, true]) assert.equal(positiveId(value), null, String(value));
});

test("error messages come from Errors and from Supabase's plain error objects", () => {
  assert.equal(errorMessage(new Error("boom"), "fallback"), "boom");
  assert.equal(errorMessage({ message: "duplicate key", code: "23505" }, "fallback"), "duplicate key");
  assert.equal(errorMessage(new Response("nope", { status: 404 }), "fallback"), "fallback");
  assert.equal(errorMessage(null, "fallback"), "fallback");
});

test("the household's today is its own calendar date, not UTC's", () => {
  // 11:30pm on Dec 31 in New York is already Jan 1 in UTC; the export and reminders use Dec 31.
  assert.equal(isoDate(householdToday(new Date("2027-01-01T04:30:00Z"))), "2026-12-31");
});

test("members with hideInvestments get sync results without investment counts", () => {
  const result = {
    itemId: 4, ok: true, accounts: 3, holdings: 12, investmentTransactions: 40,
    products: { transactions: "ok", liabilities: "not_available", holdings: "ok", investment_transactions: "ok" },
    transactions: { added: 2, modified: 0, removed: 0, skipped: 0 },
  };
  assert.deepEqual(hideInvestmentCounts(result), {
    ...result, holdings: 0, investmentTransactions: 0, products: { transactions: "ok", liabilities: "not_available" },
  });
  const failed = { ok: false, error: "Couldn't sync yet" };
  assert.equal(hideInvestmentCounts(failed), failed);
});

test("CSV export quotes cells with carriage returns as well as quotes, commas and newlines", () => {
  assert.equal(toCsv([["plain", 'say "hi"', "a,b", "two\nlines", "old\r\nmac"]]), 'plain,"say ""hi""","a,b","two\nlines","old\r\nmac"');
});
