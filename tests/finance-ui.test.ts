import assert from "node:assert/strict";
import test from "node:test";
import { chartWindowEnd, elapsedMonths, transactionOrFilter, transactionsBefore } from "../app/lib/core/finance.ts";
import { balanceSeries, snapshotKey, snapshotLoadStart, withLiveEnd } from "../app/lib/core/investments.ts";
import { splitMask } from "../app/lib/presentation/account-labels.ts";
import { darkTextOn, niceStep, niceTicks, percent, signedMoney, signedPercent, tickLabels, timeAxisLabels } from "../app/lib/presentation/finance-format.ts";
import { monthName } from "../app/lib/presentation/format.ts";
import { csvAmount, csvField, transactionsCsv } from "../app/lib/presentation/transaction-view.ts";

test("the 12-month averages count only the elapsed part of this month", () => {
  assert.equal(elapsedMonths("2026-11-30", 12), 12);
  assert.ok(Math.abs(elapsedMonths("2026-11-03", 12) - (11 + 3 / 30)) < 1e-9);
  assert.ok(Math.abs(elapsedMonths("2026-02-14", 12) - 11.5) < 1e-9);
});

test("the cash flow chart window only moves when the picked month is outside it", () => {
  // 24 months, a 12-month window ending on the newest (index 23).
  assert.equal(chartWindowEnd(23, 16, 12, 24), 23, "a visible month keeps the window");
  assert.equal(chartWindowEnd(23, 12, 12, 24), 23, "the oldest visible month keeps it too");
  assert.equal(chartWindowEnd(23, 11, 12, 24), 22, "one before the window shifts it by one");
  assert.equal(chartWindowEnd(23, 0, 12, 24), 11, "the oldest month shows at the left edge");
  assert.equal(chartWindowEnd(11, 12, 12, 24), 12, "one after the window shifts it by one");
  assert.equal(chartWindowEnd(11, 30, 12, 24), 23, "never past the newest month");
  assert.equal(chartWindowEnd(3, 2, 12, 24), 11, "a window can't end before it's full");
  assert.equal(chartWindowEnd(23, -1, 12, 24), 23, "an unknown month (the 12-month view) keeps it");
  assert.equal(chartWindowEnd(5, 2, 12, 6), 5, "fewer months than the window");
});

test("transaction keyset paging filter", () => {
  assert.equal(transactionsBefore({ date: "2026-10-03", id: 42 }), "or(date.lt.2026-10-03,and(date.eq.2026-10-03,id.lt.42))");
  assert.throws(() => transactionsBefore({ date: "2026-10-03),x.eq.(1", id: 42 }));
  assert.throws(() => transactionsBefore({ date: "2026-10-03", id: 4.5 }));
});

test("transactionOrFilter combines the category filter and the paging cursor into one .or() argument", () => {
  const cursor = { date: "2026-10-03", id: 42 };
  assert.equal(transactionOrFilter(undefined), null);
  assert.equal(transactionOrFilter([]), null);
  assert.equal(transactionOrFilter([3, 5]), "category_id.in.(3,5)");
  assert.equal(transactionOrFilter([null]), "category_id.is.null");
  assert.equal(transactionOrFilter([3, null]), "category_id.in.(3),category_id.is.null");
  assert.equal(transactionOrFilter(undefined, cursor), "date.lt.2026-10-03,and(date.eq.2026-10-03,id.lt.42)");
  assert.equal(transactionOrFilter([3, null], cursor), "and(or(category_id.in.(3),category_id.is.null),or(date.lt.2026-10-03,and(date.eq.2026-10-03,id.lt.42)))");
  assert.equal(transactionOrFilter([null], cursor), "and(or(category_id.is.null),or(date.lt.2026-10-03,and(date.eq.2026-10-03,id.lt.42)))");
  assert.throws(() => transactionOrFilter([1.5]));
});

test("snapshot loads start a little before the range, or load everything", () => {
  assert.equal(snapshotLoadStart("2026-11-02", "3M"), "2026-07-19");
  assert.equal(snapshotLoadStart("2026-11-02", "1Y"), "2025-10-19");
  assert.equal(snapshotLoadStart("2026-11-02", "all"), null);
  assert.equal(snapshotKey({ plaidAccountId: 4, manualAccountId: null }), "p4");
  assert.equal(snapshotKey({ plaidAccountId: null, manualAccountId: 9 }), "m9");
});

test("withLiveEnd ends a copy of the series on today's live value", () => {
  const series = [{ date: "2026-10-30", valueCents: 100 }, { date: "2026-11-01", valueCents: 200 }];
  assert.deepEqual(withLiveEnd(series, "2026-11-02", 250), [...series, { date: "2026-11-02", valueCents: 250 }]);
  assert.deepEqual(withLiveEnd(series, "2026-11-01", 250), [series[0], { date: "2026-11-01", valueCents: 250 }]);
  assert.equal(series.length, 2, "the input isn't changed");
  assert.equal(series[1].valueCents, 200);
  assert.deepEqual(withLiveEnd([], "2026-11-02", 250), []);
});

test("splitMask keeps an account's last digits apart from its name", () => {
  assert.deepEqual(splitMask("Plaid Checking ··1234"), { name: "Plaid Checking", mask: "··1234" });
  assert.deepEqual(splitMask("biz plat HK7"), { name: "biz plat HK7", mask: "" });
  assert.deepEqual(splitMask("··1234"), { name: "··1234", mask: "" });
});

test("percent formats shares the same everywhere", () => {
  assert.equal(percent(0.074), "7.4%");
  assert.equal(percent(0.4237), "42%");
  assert.equal(percent(0), "0.0%");
  assert.equal(percent(-0.05), "−5.0%");
  assert.equal(percent(-0.0001), "0.0%");
  assert.equal(percent(0.09996), "10%", "digits are picked after rounding");
  assert.equal(percent(0.0994), "9.9%");
  assert.equal(signedPercent(0.052), "+5.2%");
  assert.equal(signedPercent(-0.12), "−12%");
  assert.equal(signedPercent(null), "");
  assert.equal(signedMoney(1234_00), "+$1,234");
  assert.equal(signedMoney(-56_00), "−$56");
  assert.equal(signedMoney(40), "$0", "a change that rounds to zero has no sign");
  assert.equal(signedMoney(-40), "$0");
  assert.equal(signedMoney(60), "+$1");
});

test("niceTicks gives round steps that cover the range", () => {
  assert.deepEqual(niceTicks(0, 1_000_000), [0, 250_000, 500_000, 750_000, 1_000_000]);
  assert.deepEqual(niceTicks(0, 900_000), [0, 250_000, 500_000, 750_000, 1_000_000]);
  const ticks = niceTicks(9_812_345, 10_480_000);
  assert.ok(ticks[0] <= 9_812_345 && ticks[ticks.length - 1] >= 10_480_000);
  assert.ok(niceTicks(500_000, 500_000).length >= 2, "a flat line still gets an axis");
  // A near-flat series still gets distinct, whole-dollar ticks.
  const flat = niceTicks(100_000, 100_001);
  assert.equal(new Set(flat).size, flat.length);
  assert.ok(flat.length >= 2 && flat.every((tick) => tick % 100 === 0));
  assert.deepEqual(niceTicks(45_000, 46_000), [45_000, 45_500, 46_000], "no 2.5 step that lands on cents");
});

test("niceStep picks 1, 2, 2.5 or 5 × a power of ten, in whole dollars", () => {
  assert.equal(niceStep(0), 100);
  assert.equal(niceStep(-5), 100);
  assert.equal(niceStep(37), 100);
  assert.equal(niceStep(250), 500);
  assert.equal(niceStep(1_800), 2_000);
  assert.equal(niceStep(2_100), 2_500);
  assert.equal(niceStep(750_000), 1_000_000);
  assert.equal(niceStep(1_000_000), 1_000_000);
});

test("axis tick labels show enough precision that no two read the same", () => {
  const distinct = (labels: string[]) => new Set(labels).size === labels.length;
  // $1M net worth moving $30K.
  assert.deepEqual(tickLabels(niceTicks(100_000_000, 103_000_000)), ["$1M", "$1.01M", "$1.02M", "$1.03M"]);
  // $12K moving $150: whole dollars read better than "$12.05K".
  assert.deepEqual(tickLabels(niceTicks(1_200_000, 1_215_000)), ["$12,000", "$12,050", "$12,100", "$12,150"]);
  assert.ok(distinct(tickLabels(niceTicks(250_000_000, 251_500_000))));
  assert.deepEqual(tickLabels(niceTicks(45_000, 46_000)), ["$450", "$455", "$460"]);
  assert.deepEqual(tickLabels(niceTicks(0, 1_000_000)), ["$0", "$2.5K", "$5K", "$7.5K", "$10K"]);
  assert.deepEqual(tickLabels([-5_000_000, 0, 5_000_000, 10_000_000]), ["−$50K", "$0", "$50K", "$100K"]);
  assert.deepEqual(tickLabels([99_500_000, 100_000_000, 100_500_000]), ["$995K", "$1M", "$1.005M"]);
});

test("time axis labels never repeat a date", () => {
  assert.deepEqual(timeAxisLabels(["2026-11-01", "2026-11-02"], 5), [{ fraction: 0, text: "Nov 1" }, { fraction: 1, text: "Nov 2" }]);
  const three = timeAxisLabels(["2026-10-31", "2026-11-01", "2026-11-02"], 5);
  assert.deepEqual(three.map((label) => label.text), ["Oct 31", "Nov 1", "Nov 2"]);
  // Many points over two days: still one label per day.
  const daily = Array.from({ length: 3 }, (_, index) => `2026-11-0${index + 1}`);
  assert.equal(timeAxisLabels(daily, 2).length, 2);
  // A long span: months and years, evenly spaced, no repeats.
  const long = Array.from({ length: 401 }, (_, index) => new Date(Date.UTC(2025, 8, 27 + index)).toISOString().slice(0, 10));
  const labels = timeAxisLabels(long, 5);
  assert.equal(labels.length, 5);
  assert.equal(labels[0].text, "Sep 2025");
  assert.equal(labels[4].text, "Nov 2026");
  assert.deepEqual(labels.map((label) => label.fraction), [0, 0.25, 0.5, 0.75, 1]);
  assert.equal(new Set(labels.map((label) => label.text)).size, labels.length);
});

test("monthName names a YYYY-MM month in UTC", () => {
  assert.equal(monthName("2026-11"), "Nov");
  assert.equal(monthName("2026-01", "long"), "January");
  assert.equal(monthName("2026-12-01"), "Dec");
});

test("segment labels pick dark ink on light fills and white on dark ones", () => {
  // The light-mode "Everything else" gray, aqua and pink read better in near-black.
  assert.equal(darkTextOn("#a7b0ba"), true);
  assert.equal(darkTextOn("#1baf7a"), true);
  assert.equal(darkTextOn("rgb(232, 123, 164)"), true);
  assert.equal(darkTextOn("#fd0"), true);
  // Violet, green and the dark-mode gray keep white.
  assert.equal(darkTextOn("#6250d6"), false);
  assert.equal(darkTextOn("rgba(93, 105, 118, 1)"), false);
  assert.equal(darkTextOn("#008300"), false);
  assert.equal(darkTextOn("var(--cat-1)"), null);
});

test("an archived manual account counts in net worth history through the day it was archived", () => {
  const snapshots = [
    { date: "2026-11-01", plaidAccountId: 1, manualAccountId: null, balanceCents: 1_000 },
    { date: "2026-11-01", plaidAccountId: null, manualAccountId: 7, balanceCents: 500 },
    { date: "2026-11-02", plaidAccountId: 1, manualAccountId: null, balanceCents: 1_100 },
    { date: "2026-11-03", plaidAccountId: 1, manualAccountId: null, balanceCents: 1_200 },
    { date: "2026-11-04", plaidAccountId: 1, manualAccountId: null, balanceCents: 1_300 },
  ];
  const lastDays = new Map([["m7", "2026-11-02"]]);
  assert.deepEqual(balanceSeries(snapshots, undefined, lastDays).map((point) => point.valueCents), [1_500, 1_600, 1_200, 1_300], "carried forward through Nov 2, gone from Nov 3");
  assert.deepEqual(balanceSeries(snapshots).map((point) => point.valueCents), [1_500, 1_600, 1_700, 1_800], "without an end it carries forward for good");
  // A snapshot written after the last day (e.g. on the archive day after the sync) doesn't count.
  const late = [...snapshots, { date: "2026-11-03", plaidAccountId: null, manualAccountId: 7, balanceCents: 900 }];
  assert.deepEqual(balanceSeries(late, undefined, lastDays).map((point) => point.valueCents), [1_500, 1_600, 1_200, 1_300]);
});

test("transactions CSV: signed amounts, short account names and safe text", () => {
  assert.equal(csvAmount(-1234), "-12.34");
  assert.equal(csvAmount(120_000), "1200.00");
  assert.equal(csvAmount(5), "0.05");
  assert.equal(csvField('Joe\'s "Diner", NYC'), '"Joe\'s ""Diner"", NYC"');
  assert.equal(csvField("=HYPERLINK(1)"), "'=HYPERLINK(1)", "no formulas");
  assert.equal(csvField("-12.34", { number: true }), "-12.34");
  const csv = transactionsCsv([
    { date: "2026-11-03", merchantName: "Uber", name: "UBER TRIP", categoryId: 7, plaidAccountId: 2, amountCents: -1_850, notes: "to airport\nlate", excluded: false },
    { date: "2026-11-01", merchantName: null, name: "PAYROLL", categoryId: null, plaidAccountId: 1, amountCents: 300_000, notes: null, excluded: true },
  ], { category: (id) => (id === 7 ? "Transportation" : ""), account: (id) => (id === 2 ? "biz plat HK9" : "Checking ··1234") });
  assert.equal(csv, [
    "Date,Merchant,Description,Category,Account,Amount,Notes,Excluded",
    '2026-11-03,Uber,UBER TRIP,Transportation,biz plat HK9,-18.50,"to airport\nlate",no',
    "2026-11-01,PAYROLL,PAYROLL,,Checking ··1234,3000.00,,yes",
    "",
  ].join("\r\n"));
});
