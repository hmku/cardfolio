import assert from "node:assert/strict";
import test from "node:test";
import {
  bonusProgress, CARRY_OVER_DAYS, CONFIRM_WAIT_DAYS, creditChecks, creditConfirmations, creditKeywords, creditMatchScore, creditSuggestions, isAnnualFee, isBonusSpend, isCardPayment, latestFeePosting,
  linkedCard, paymentStatus, paymentsDue, suggestionKey, summarizeCardPlaid,
  type CardPlaidData, type CardTransaction, type LinkedCard,
} from "../app/lib/core/card-plaid.ts";
import { creditAmount, creditState, creditSummary, parseAmountOverrides } from "../app/lib/core/credits.ts";
import { exportTables } from "../app/lib/core/export.ts";
import { indexPortfolio, type Account, type Cadence, type Credit, type CreditUse, type Holding } from "../app/lib/core/model.ts";
import { dailyReminder } from "../app/lib/core/reminders.ts";
import { dueItems } from "../app/lib/core/stats.ts";
import { bonusHistoryWarning, bonusProgressText, feePostingText, paymentText } from "../app/lib/presentation/card-plaid.ts";
import { cardStatus } from "../app/lib/presentation/card-status.ts";
import { checkText, dueText } from "../app/lib/presentation/due.ts";

const today = new Date(2026, 10, 2, 12); // Mon Nov 2, 2026

let creditId = 0;
const credit = (productId: number, name: string, amountCents: number, cadence: Cadence, mode: Credit["mode"] = "track"): Credit =>
  ({ id: ++creditId, productId, name, amountCents, cadence, remind: true, mode, startsOn: null, endsOn: null, sort: creditId });

const credits = [
  credit(1, "Uber Cash", 1500, "monthly"),
  credit(1, "Uber One", 12000, "calendar_year"),
  credit(1, "Resy", 10000, "quarterly"),
  credit(1, "Digital entertainment", 2500, "monthly"),
  credit(1, "Airline fee", 20000, "calendar_year"),
  credit(1, "CLEAR", 20900, "calendar_year"),
  credit(1, "Walmart+", 1295, "monthly"),
  credit(1, "lululemon", 7500, "quarterly"),
  credit(1, "Saks", 5000, "semiannual", "skip"),
  credit(2, "Dell", 15000, "semiannual"),
  credit(2, "Hilton", 5000, "quarterly"),
];
const byName = (name: string) => credits.find((item) => item.name === name)!;

const plat: Account = {
  id: 1, personId: 1, appliedOn: "2026-08-30", approvedOn: "2026-09-01", openedVia: "applied", status: "open", closedOn: null,
  bonus: { amount: 175000, unit: "points", spendCents: 800000, months: 6 }, bonusEarned: false, note: null,
};
const bizPlat: Account = { ...plat, id: 2, appliedOn: "2023-10-01", approvedOn: "2023-10-03", bonus: null };
const gold: Account = { ...plat, id: 3, approvedOn: "2026-10-01", bonus: { amount: 60000, unit: "points", spendCents: 600000, months: 6 } };
const holdings: Holding[] = [
  { id: 11, accountId: 1, personId: 1, productId: 1, number: 2, startedOn: "2026-09-01", endedOn: null, change: "opened", annualFeeCents: 89500, last4: "51001" },
  { id: 12, accountId: 2, personId: 1, productId: 2, number: 7, startedOn: "2023-10-03", endedOn: null, change: "opened", annualFeeCents: 69500, last4: "52002" },
  { id: 13, accountId: 3, personId: 1, productId: 3, number: 1, startedOn: "2026-10-01", endedOn: null, change: "opened", annualFeeCents: 32500, last4: "53003" },
];

function fixture(uses: CreditUse[] = []) {
  return indexPortfolio({
    people: [{ id: 1, name: "Alex", code: "AK", email: null, sort: 0 }],
    products: [
      { id: 1, slug: "amex plat", shortName: null, name: "Amex Platinum", issuer: "Amex", kind: "personal", annualFeeCents: 89500 },
      { id: 2, slug: "biz plat", shortName: null, name: "Amex Business Platinum", issuer: "Amex", kind: "business", annualFeeCents: 69500 },
      { id: 3, slug: "amex gold", shortName: null, name: "Amex Gold", issuer: "Amex", kind: "personal", annualFeeCents: 32500 },
    ],
    accounts: [plat, bizPlat, gold], holdings, credits, uses, optOuts: [],
    rules: [{ id: "default-close", name: "Annual fee review", actionCode: "CLOSE", priority: 10, enabled: true, conditions: { requiresOpen: true, approvalAgeMin: 181, annualFeeMin: 1, anniversaryBeforeDays: 19, anniversaryAfterDays: 59 } }],
  });
}

let transactionId = 0;
const tx = (plaidAccountId: number, date: string, amountCents: number, name: string, extra: Partial<CardTransaction> = {}): CardTransaction =>
  ({ id: ++transactionId, plaidAccountId, date, amountCents, name, merchantName: null, pending: false, categoryPrimary: null, categoryDetailed: null, ...extra });

const card = (plaidAccountId: number, accountId: number, extra: Partial<LinkedCard> = {}): LinkedCard => ({
  plaidAccountId, accountId, currentCents: 234500, limitCents: 2500000, statementCents: 123400, statementDate: "2026-10-24", minimumCents: 4000,
  dueDate: "2026-11-05", lastPaymentCents: 50000, lastPaymentDate: "2026-10-10", overdue: false, updatedAt: "2026-11-02T09:00:00Z", historyComplete: true, ...extra,
});

test("credit keywords come from an alias or the credit's own name", () => {
  assert.deepEqual(creditKeywords({ name: "Uber Cash" }), { phrases: ["uber"], unless: ["uber one"], exact: [] });
  assert.deepEqual(creditKeywords({ name: "Uber One" }).phrases, ["uber one"]);
  assert.deepEqual(creditKeywords({ name: "lululemon credit" }).phrases, ["lululemon"]);
  assert.deepEqual(creditKeywords({ name: "Dell" }).phrases, ["dell"]);
  assert.deepEqual(creditKeywords({ name: "Airline fee" }).phrases, ["airline"]);
  assert.deepEqual(creditKeywords({ name: "$200 Credit" }).phrases, [], "nothing distinctive: never matches");

  const score = (name: string, text: string, merchantName: string | null = null) => creditMatchScore({ name }, { name: text, merchantName });
  assert.ok(score("Uber One", "UBER ONE MEMBERSHIP CREDIT") > 0);
  assert.equal(score("Uber Cash", "UBER ONE MEMBERSHIP CREDIT"), 0, "Uber One postings aren't Uber Cash");
  assert.ok(score("Digital entertainment", "Platinum Digital Entertainment Credit") > 0);
  assert.ok(score("Airline fee", "AMEX AIRLINE FEE REIMBURSEMENT") > 0);
  assert.ok(score("Walmart+", "Walmart+ Credit") > 0);
  assert.ok(score("CLEAR", "CLEAR PLUS CREDIT") > 0);
  assert.equal(score("CLEAR", "CLEARWATER MARINA REFUND"), 0, "whole words only");
  assert.ok(score("Resy", "AMEX DINING CREDIT", "Resy") > 0, "the merchant name counts too");
  assert.equal(score("Dell", "DELTA AIR LINES"), 0);

  // The wording Amex uses for its statement credits.
  assert.ok(score("Fine Hotels", "Platinum Hotel Credit") > 0);
  assert.ok(score("Fine Hotels", "Platinum Lodging Credit") > 0);
  assert.ok(score("Fine Hotels", "AMEX Fine Hotels andAmexTravel.com") > 0);
  assert.ok(score("Hilton", "Hilton") > 0);
  assert.ok(score("Dell", "Dell Statement Credit Benefit") > 0);
  assert.ok(score("ChatGPT", "ChatGPT Business Credit") > 0);
  assert.ok(score("Delta Stays", "AMEX DELTA STAYS CREDIT") > 0);
  assert.ok(score("CLEAR", "AMEX CLEAR PLUS CREDIT") > 0);
  assert.ok(score("Wireless", "AMEX Wireless Credit") > 0);
  assert.ok(score("Uber One", "Platinum Uber One Credit", "Uber") > 0);
  assert.equal(score("Uber Cash", "Platinum Uber One Credit", "Uber"), 0);
  assert.equal(score("Airline fee", "United Airlines", "United Airlines"), 0, "an airline refund isn't the airline fee credit");
  assert.equal(score("Fine Hotels", "THE GRAND HOTEL 0123DENVER"), 0, "a hotel refund isn't the Fine Hotels credit");
});

test("payments, purchases and fees are told apart", () => {
  assert.ok(isCardPayment(tx(10, "2026-10-30", 50000, "AUTOPAY PAYMENT - THANK YOU")));
  assert.ok(isCardPayment(tx(10, "2026-10-30", 50000, "ONLINE TRANSFER", { categoryDetailed: "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT" })));
  assert.ok(!isCardPayment(tx(10, "2026-10-30", 10000, "AMEX Resy Credit")));
  assert.ok(isBonusSpend(tx(10, "2026-10-01", -5000, "WHOLE FOODS")));
  assert.ok(!isBonusSpend(tx(10, "2026-10-01", -89500, "PLATINUM ANNUAL FEE")));
  assert.ok(!isBonusSpend(tx(10, "2026-10-01", -1234, "INTEREST CHARGE ON PURCHASES")));
  assert.ok(!isBonusSpend(tx(10, "2026-10-01", -1234, "CASH APP", { categoryPrimary: "TRANSFER_OUT" })));
  assert.ok(!isBonusSpend(tx(10, "2026-10-01", 5000, "REFUND")));
  assert.ok(isAnnualFee({ name: "ANNUAL MEMBERSHIP FEE", merchantName: null }));
  assert.ok(!isAnnualFee({ name: "FOREIGN TRANSACTION FEE", merchantName: null }));
});

test("credit suggestions match name, current period and amount, once per credit", () => {
  const portfolio = fixture();
  const transactions = [
    tx(10, "2026-11-01", 10000, "AMEX Resy Credit"),
    tx(10, "2026-11-01", 2500, "PLATINUM DIGITAL ENTERTAINMENT CREDIT"),
    tx(10, "2026-11-02", 1500, "Uber Cash Credit", { pending: true }),
    tx(10, "2026-10-20", 1295, "Walmart+ Credit"), // October: not the current month
    tx(10, "2026-11-01", 1295, "Walmart+ Credit"),
    tx(10, "2026-11-02", 1295, "Walmart+ Credit"), // second posting: the month is already covered
    tx(10, "2026-10-05", 4000, "LULULEMON ATHLETICA"), // Q4, no credit word
    tx(10, "2026-10-06", 50000, "LULULEMON ATHLETICA"), // far over $75: a refund
    tx(10, "2026-10-30", 200000, "AUTOPAY PAYMENT - THANK YOU"),
    tx(10, "2026-10-10", 9900, "UBER ONE MEMBERSHIP CREDIT"),
    tx(11, "2026-08-03", 15000, "DELL TECHNOLOGIES CREDIT"), // H2 (Jul-Dec)
    tx(11, "2026-10-12", 5000, "SAKS CREDIT"), // not a biz plat credit
    tx(11, "2026-10-14", 5000, "Hilton"), // how Amex posts the Hilton credit: no "credit" word
    tx(99, "2026-11-01", 10000, "AMEX Resy Credit"), // not a linked card
  ];
  const data: CardPlaidData = { cards: [card(10, 1), card(11, 2)], transactions };
  const found = creditSuggestions(portfolio, data, today);
  const summary = found.map((item) => [item.credit.name, item.transaction.date, item.recordCents, item.maybeRefund]);
  assert.deepEqual(summary, [
    ["Dell", "2026-08-03", 15000, false],
    ["lululemon", "2026-10-05", 4000, true],
    ["Uber One", "2026-10-10", 9900, false],
    ["Hilton", "2026-10-14", 5000, false],
    ["Resy", "2026-11-01", 10000, false],
    ["Digital entertainment", "2026-11-01", 2500, false],
    ["Walmart+", "2026-11-01", 1295, false],
  ]);
  assert.equal(found[0].holding.id, 12);
  assert.equal(found[3].period.key, "2026-Q4");

  // Dismissed (or accepted here) suggestions stay hidden and don't fall through to another credit.
  const resy = found.find((item) => item.credit.name === "Resy")!;
  assert.equal(resy.key, suggestionKey(resy.transaction.id, byName("Resy").id));
  assert.ok(!creditSuggestions(portfolio, data, today, new Set([resy.key])).some((item) => item.transaction.id === resy.transaction.id));

  // Already recorded: by a person (credit used up) or from Plaid on another device (dated on/after the posting).
  const used = fixture([{ id: 1, creditId: byName("Resy").id, holdingId: 11, periodKey: "2026-Q4", amountCents: 10000, usedOn: "2026-10-02", recordedBy: null, source: "manual" }]);
  assert.ok(!creditSuggestions(used, data, today).some((item) => item.credit.name === "Resy"));
  const viaPlaid = fixture([{ id: 1, creditId: byName("Uber One").id, holdingId: 11, periodKey: "2026", amountCents: 9900, usedOn: "2026-10-10", recordedBy: null, source: "plaid" }]);
  assert.ok(!creditSuggestions(viaPlaid, data, today).some((item) => item.credit.name === "Uber One"));

  // A partial use marked by hand: the first posting is the bank confirming it (no suggestion);
  // a later one adds up, capped at the credit's amount.
  const partial = fixture([{ id: 1, creditId: byName("lululemon").id, holdingId: 11, periodKey: "2026-Q4", amountCents: 5000, usedOn: "2026-10-01", recordedBy: null, source: "manual" }]);
  assert.ok(!creditSuggestions(partial, data, today).some((item) => item.credit.name === "lululemon"));
  const second = { ...data, transactions: [...data.transactions, tx(10, "2026-10-20", 3000, "AMEX lululemon Credit")] };
  assert.deepEqual(creditSuggestions(partial, second, today).filter((item) => item.credit.name === "lululemon").map((item) => [item.transaction.date, item.recordCents]), [["2026-10-20", 7500]]);
  const lulu = creditConfirmations(partial, second, today).get(`${byName("lululemon").id}:11`)!;
  assert.equal(lulu.status, "confirmed", "the same first posting confirms the use marked by hand");

  // Always-used and not-using credits never get suggestions.
  const auto = indexPortfolio({ ...portfolio, credits: credits.map((item) => (item.name === "Resy" ? { ...item, mode: "auto" as const } : item)) });
  assert.ok(!creditSuggestions(auto, data, today).some((item) => item.credit.name === "Resy"));
});

test("credits marked used by hand are checked against the bank's statement credits", () => {
  const use = (id: number, name: string, holdingId: number, periodKey: string, amountCents: number, usedOn: string, source: CreditUse["source"] = "manual"): CreditUse =>
    ({ id, creditId: byName(name).id, holdingId, periodKey, amountCents, usedOn, recordedBy: "Alex", source });
  const portfolio = fixture([
    use(1, "Resy", 11, "2026-Q4", 10000, "2026-10-20"), // credited the next day
    use(2, "lululemon", 11, "2026-Q4", 7500, "2026-10-30"), // 3 days ago: still waiting
    use(3, "Hilton", 12, "2026-Q4", 5000, "2026-10-05"), // a month ago, nothing posted
    use(4, "Dell", 12, "2026-H2", 15000, "2026-09-01"), // Amex credited less than the full credit
    use(5, "Uber One", 11, "2026", 9900, "2026-10-10", "plaid"), // accepted from a bank suggestion
    use(6, "Walmart+", 13, "2026-11", 1295, "2026-11-01"), // Amex Gold has no Walmart+ credit: not tracked there
  ]);
  const data: CardPlaidData = {
    cards: [card(10, 1), card(11, 2)],
    transactions: [
      tx(10, "2026-09-20", 10000, "Platinum Resy Credit"), // Q3: last quarter's credit
      tx(10, "2026-10-21", 10000, "Platinum Resy Credit"),
      tx(10, "2026-10-25", 200000, "AUTOPAY PAYMENT - THANK YOU"),
      tx(10, "2026-10-26", 4000, "LULULEMON ATHLETICA", { pending: true, amountCents: -4000 }), // the purchase itself
      tx(11, "2026-08-20", 9300, "Dell Statement Credit Benefit"),
      tx(11, "2026-10-12", 5000, "SAKS CREDIT"),
    ],
  };
  const found = creditConfirmations(portfolio, data, today);
  const summary = [...found.values()].map((item) => [item.credit.name, item.status, item.recordedCents, item.postedCents, item.markedOn]);
  assert.deepEqual(summary.sort((left, right) => String(left[0]).localeCompare(String(right[0]))), [
    ["Dell", "confirmed", 15000, 9300, "2026-09-01"],
    ["Hilton", "missing", 5000, 0, "2026-10-05"],
    ["lululemon", "waiting", 7500, 0, "2026-10-30"],
    ["Resy", "confirmed", 10000, 10000, "2026-10-20"],
  ]);
  const resy = found.get(`${byName("Resy").id}:11`)!;
  assert.equal(resy.key, `${byName("Resy").id}:11:2026-Q4`);
  assert.deepEqual(resy.postings.map((item) => item.date), ["2026-10-21"]);
  assert.equal(CONFIRM_WAIT_DAYS, 10);

  // A late posting turns "missing" into "confirmed"; a pending one counts too.
  const later = { ...data, transactions: [...data.transactions, tx(11, "2026-11-01", 5000, "Hilton", { pending: true })] };
  assert.equal(creditConfirmations(portfolio, later, today).get(`${byName("Hilton").id}:12`)!.status, "confirmed");

  // Not checked while Plaid is still fetching the login's history, or for unlinked cards.
  assert.equal(creditConfirmations(portfolio, { ...data, cards: [card(10, 1, { historyComplete: false })] }, today).size, 0);
  assert.equal(creditConfirmations(portfolio, { ...data, cards: [] }, today).size, 0);
  assert.equal(summarizeCardPlaid(portfolio, data, today).confirmations.size, 4);
});

test("bank checks read every Plaid card on the account and follow a credit past a product change", () => {
  const hilton = (holdingId: number, usedOn: string): CreditUse =>
    ({ id: 1, creditId: byName("Hilton").id, holdingId, periodKey: "2026-Q4", amountCents: 5000, usedOn, recordedBy: "Alex", source: "manual" });
  // A replacement card (new number) linked as a second Plaid account: the posting on either one counts.
  const portfolio = fixture([hilton(12, "2026-10-05")]);
  const posting = tx(21, "2026-10-14", 5000, "Hilton");
  for (const cards of [[card(21, 2), card(22, 2)], [card(22, 2), card(21, 2)]]) {
    const found = creditConfirmations(portfolio, { cards, transactions: [posting] }, today).get(`${byName("Hilton").id}:12`)!;
    assert.equal(found.status, "confirmed");
    assert.deepEqual(found.postings, [posting]);
  }
  assert.equal(creditConfirmations(portfolio, { cards: [card(21, 2), card(22, 2, { historyComplete: false })], transactions: [posting] }, today).size, 0,
    "not checked while either card's history is loading");

  // Amex Gold upgraded to a Platinum on Nov 1: the Gold dining credit used in October posts on the change day.
  const dining = { ...credit(3, "Dining credit", 1000, "quarterly"), id: 900 };
  const changed = indexPortfolio({
    ...fixture(),
    credits: [...credits, dining],
    holdings: [...holdings.map((item) => (item.id === 13 ? { ...item, endedOn: "2026-11-01" } : item)),
      { id: 14, accountId: 3, personId: 1, productId: 1, number: 3, startedOn: "2026-11-01", endedOn: null, change: "upgrade", annualFeeCents: 89500, last4: "53003" }],
    uses: [{ id: 1, creditId: dining.id, holdingId: 13, periodKey: "2026-Q4", amountCents: 1000, usedOn: "2026-10-25", recordedBy: "Alex", source: "manual" }],
  });
  const late = tx(30, "2026-11-01", 1000, "AMEX Dining Credit");
  const found = creditConfirmations(changed, { cards: [card(30, 3)], transactions: [late] }, today).get(`${dining.id}:13`)!;
  assert.equal(found.status, "confirmed");
  assert.deepEqual(found.postings, [late]);
});

test("To do checks name the credit once, with the short card name", () => {
  const portfolio = fixture([{ id: 1, creditId: byName("Hilton").id, holdingId: 12, periodKey: "2026-Q4", amountCents: 5000, usedOn: "2026-10-05", recordedBy: "Alex", source: "manual" }]);
  const hilton = creditConfirmations(portfolio, { cards: [card(11, 2)], transactions: [] }, today).get(`${byName("Hilton").id}:12`)!;
  assert.deepEqual(checkText(portfolio, hilton, today), { label: "Check", name: "Hilton credit on biz plat AK7", text: "Hilton credit on biz plat AK7 hasn't posted", when: "marked used Oct 5" });
  const dining = { ...hilton, credit: { ...hilton.credit, name: "Dining credit" }, markedOn: null };
  assert.equal(checkText(portfolio, dining, today).name, "Dining credit on biz plat AK7", "not \"Dining credit credit\"");
  assert.equal(checkText(portfolio, dining, today).when, "Q4 ends Dec 31");
});

test("payment status: statement due soon, paid, overdue", () => {
  const portfolio = fixture();
  const due = paymentStatus(card(10, 1), [], today);
  assert.equal(due.daysLeft, 3);
  assert.equal(due.remainingCents, 123400);
  assert.ok(due.needsPayment);
  assert.equal(paymentText(due), "$1,234 due Nov 5");

  const paidByTransaction = paymentStatus(card(10, 1), [tx(10, "2026-10-30", 123400, "AUTOPAY PAYMENT - THANK YOU")], today);
  assert.equal(paidByTransaction.remainingCents, 0);
  assert.ok(!paidByTransaction.needsPayment);
  assert.equal(paymentText(paidByTransaction), "Statement paid");
  const paidPerPlaid = paymentStatus(card(10, 1, { lastPaymentCents: 123400, lastPaymentDate: "2026-10-28" }), [], today);
  assert.ok(!paidPerPlaid.needsPayment, "Plaid's last payment after the statement counts");
  const later = paymentStatus(card(10, 1, { dueDate: "2026-11-20" }), [], today);
  assert.ok(!later.needsPayment, "not within 5 days yet");
  assert.equal(paymentStatus(card(10, 1, { statementCents: 0 }), [], today).needsPayment, false);

  const data: CardPlaidData = { cards: [card(10, 1), card(11, 2, { overdue: true, dueDate: "2026-10-28" })], transactions: [] };
  const payments = paymentsDue(portfolio, data, today);
  assert.deepEqual(payments.map((item) => [item.account.id, item.payment.overdue]), [[1, false], [2, true]]);
  const items = dueItems(portfolio, today, undefined, payments).filter((item) => item.kind === "payment");
  assert.equal(items[0].account.id, 2, "overdue first");
  assert.deepEqual(dueText(portfolio, items[0], today), { label: "Overdue", text: "biz plat AK7 payment is overdue: pay at least $40", when: "was due Oct 28" });
  assert.deepEqual(dueText(portfolio, items[1], today), { label: "Pay", text: "$1,234 statement balance on amex plat AK2", when: "due Nov 5 (in 3d)" });

  const reminder = dailyReminder(portfolio, today, payments)!;
  assert.ok(reminder.lines.includes("biz plat AK7 payment is overdue (minimum $40)"));
  assert.ok(reminder.lines.includes("Pay $1,234 on amex plat AK2: due in 3 days"));
  const tuesday = new Date(2026, 10, 3, 12);
  assert.deepEqual(dailyReminder(portfolio, tuesday, paymentsDue(portfolio, data, tuesday))!.lines.filter((line) => line.includes("Pay ") || line.includes("overdue")),
    ["biz plat AK7 payment is overdue (minimum $40)"], "due in 2 days: no ping, overdue pings daily");

  const status = cardStatus(portfolio, bizPlat, holdings[1], today, summarizeCardPlaid(portfolio, data, today).byAccount.get(2));
  assert.equal(status.tone, "alert");
  assert.ok(status.tags.some((tag) => tag.text === "Payment overdue · $40 minimum"));

  // Plaid's is_overdue lags: once at least the minimum is paid after the statement, it's no longer overdue.
  const paidLate: CardPlaidData = { ...data, transactions: [tx(11, "2026-10-30", 4000, "AUTOPAY PAYMENT - THANK YOU")] };
  assert.equal(paymentStatus(paidLate.cards[1], paidLate.transactions, today).overdue, false);
  assert.deepEqual(paymentsDue(portfolio, paidLate, today).map((item) => item.account.id), [1]);
  const underMinimum = paymentStatus(card(11, 2, { overdue: true }), [tx(11, "2026-10-30", 3000, "AUTOPAY PAYMENT - THANK YOU")], today);
  assert.equal(underMinimum.overdue, true, "less than the minimum is still overdue");
});

test("a credit posted on a product-change day matches the new product", () => {
  const dining = credit(3, "Dining", 1000, "monthly");
  const base = fixture();
  const portfolio = indexPortfolio({
    ...base,
    credits: [...credits, dining],
    holdings: [
      { ...holdings[0], endedOn: "2026-11-01" },
      { id: 14, accountId: 1, personId: 1, productId: 3, number: 2, startedOn: "2026-11-01", endedOn: null, change: "downgrade", annualFeeCents: 32500, last4: "51001" },
      holdings[1], holdings[2],
    ],
  });
  const data: CardPlaidData = { cards: [card(10, 1)], transactions: [tx(10, "2026-11-01", 1000, "AMEX DINING CREDIT")] };
  const found = creditSuggestions(portfolio, data, today);
  assert.deepEqual(found.map((item) => [item.credit.id, item.holding.id]), [[dining.id, 14]]);
});

test("bonus spend counts posted purchases in the window and flags missing history", () => {
  const transactions = [
    tx(10, "2026-08-30", -99900, "BEFORE APPROVAL"),
    tx(10, "2026-09-10", -100000, "WHOLE FOODS"),
    tx(10, "2026-10-01", -89500, "PLATINUM ANNUAL FEE"),
    tx(10, "2026-10-05", 2000, "REFUND"),
    tx(10, "2026-11-01", -50000, "DELTA AIR LINES", { pending: true }),
    tx(11, "2026-10-01", -700000, "OTHER CARD"),
  ];
  const linked = card(10, 1, { firstTransactionDate: "2026-08-30" });
  const progress = bonusProgress(plat, linked, transactions, today)!;
  assert.equal(progress.spentCents, 100000);
  assert.equal(progress.pendingCents, 50000);
  assert.equal(progress.leftCents, 700000);
  assert.equal(progress.daysLeft, 119);
  assert.equal(progress.historyGap, null);
  assert.equal(bonusProgressText(progress), "$1,000 of $8,000 spent (+$500 pending), 119 days left");

  assert.equal(bonusProgress(plat, card(10, 1, { firstTransactionDate: "2026-10-15" }), transactions, today)!.historyGap, "2026-10-15");
  assert.equal(bonusHistoryWarning(bonusProgress(plat, card(10, 1, { firstTransactionDate: "2026-10-15" }), transactions, today)!),
    "Plaid's transactions for this card start Oct 15, so earlier spend isn't counted.");
  assert.equal(bonusProgress(plat, card(10, 1, { firstTransactionDate: "2026-09-08" }), transactions, today)!.historyGap, null, "a first purchase a week in is normal");
  assert.equal(bonusProgress(plat, card(10, 1, { firstTransactionDate: null }), [], today)!.historyGap, "none");
  assert.equal(bonusProgress(plat, card(10, 1, { historyComplete: false }), [], today)!.historyGap, "loading");
  assert.ok(bonusProgress({ ...plat, bonus: { ...plat.bonus!, spendCents: 100000 } }, linked, transactions, today)!.met);
  assert.equal(bonusProgress(plat, null, transactions, today), null, "not linked");
  assert.equal(bonusProgress({ ...plat, bonusEarned: true }, linked, transactions, today), null);

  const portfolio = fixture();
  const view = summarizeCardPlaid(portfolio, { cards: [linked], transactions }, today);
  const status = cardStatus(portfolio, plat, holdings[0], today, view.byAccount.get(1));
  assert.ok(status.tags.some((tag) => tag.text === "175k pts: $1,000 of $8,000 spent (+$500 pending), 119 days left"));
  const bonusItem = dueItems(portfolio, new Date(2027, 0, 15, 12)).find((item) => item.kind === "bonus" && item.account.id === 1)!;
  assert.match(dueText(portfolio, bonusItem, today, view).text, /amex plat AK2 · \$1,000 of \$8,000 spent/);
});

test("annual fee postings and the unlinked case", () => {
  const transactions = [
    tx(11, "2025-10-04", -69500, "ANNUAL MEMBERSHIP FEE"),
    tx(11, "2026-10-03", -69500, "ANNUAL MEMBERSHIP FEE"),
    tx(11, "2026-10-12", -300, "FOREIGN TRANSACTION FEE"),
  ];
  const linked = card(11, 2);
  assert.deepEqual(latestFeePosting(linked, transactions, today), { date: "2026-10-03", amountCents: 69500, pending: false, refundedOn: null });
  const refunded = latestFeePosting(linked, [...transactions, tx(11, "2026-10-20", 69500, "ANNUAL MEMBERSHIP FEE REVERSAL")], today)!;
  assert.equal(refunded.refundedOn, "2026-10-20");
  assert.equal(feePostingText(refunded, today), "fee posted Oct 3: $695, refunded Oct 20");
  assert.equal(feePostingText({ ...refunded, date: "2025-12-23", refundedOn: null }, today), "fee posted Dec 23, 2025: $695", "last year's fee shows its year");
  assert.equal(latestFeePosting(null, transactions, today), null);

  const portfolio = fixture();
  const view = summarizeCardPlaid(portfolio, { cards: [linked], transactions }, today);
  const review = dueItems(portfolio, today).find((item) => item.kind === "review" && item.account.id === 2)!;
  assert.equal(dueText(portfolio, review, today, view).when, "fee posted Oct 3: $695");
  assert.equal(dueText(portfolio, review, today).when, "", "unchanged without Plaid");
  assert.ok(cardStatus(portfolio, bizPlat, holdings[1], today, view.byAccount.get(2)).tags.some((tag) => tag.text === "Keep or close? fee posted Oct 3: $695"));

  // Nothing linked: nothing changes.
  assert.equal(linkedCard({ cards: [], transactions: [] }, 1), null);
  const empty = summarizeCardPlaid(portfolio, { cards: [], transactions: [] }, today);
  assert.equal(empty.byAccount.size, 0);
  assert.deepEqual(empty.payments, []);
  assert.deepEqual(cardStatus(portfolio, plat, holdings[0], today, null), cardStatus(portfolio, plat, holdings[0], today));
});

// ---------- 2026-12-12 follow-ups ----------

const manualUse = (id: number, name: string, holdingId: number, periodKey: string, amountCents: number, usedOn: string | null, extra: Partial<CreditUse> = {}): CreditUse =>
  ({ id, creditId: byName(name).id, holdingId, periodKey, amountCents, usedOn, recordedBy: "Alex", source: "manual", ...extra });

test("a credit's own match keywords are added to its built-in ones", () => {
  assert.deepEqual(creditKeywords({ name: "Hilton", matchKeywords: "Waldorf Astoria, conrad ,, hilton" }).phrases, ["hilton", "waldorf astoria", "conrad"]);
  assert.deepEqual(creditKeywords({ name: "Uber Cash", matchKeywords: "ubereats" }), { phrases: ["uber", "ubereats"], unless: ["uber one"], exact: [] });
  assert.deepEqual(creditKeywords({ name: "$200 Credit", matchKeywords: "travel credit" }).phrases, ["travel credit"], "keywords make a nameless credit matchable");
  assert.deepEqual(creditKeywords({ name: "Dell", matchKeywords: null }).phrases, ["dell"]);
  assert.ok(creditMatchScore({ name: "Travel", matchKeywords: "chase travel" }, { name: "CHASE TRAVEL CREDIT", merchantName: null }) > 0);
  assert.equal(creditMatchScore({ name: "Uber Cash", matchKeywords: "ubereats" }, { name: "UBER ONE UBEREATS CREDIT", merchantName: null }), 0, "the alias's unless words still apply");

  const portfolio = indexPortfolio({ ...fixture(), credits: credits.map((item) => (item.name === "Hilton" ? { ...item, matchKeywords: "waldorf" } : item)) });
  const data: CardPlaidData = { cards: [card(11, 2)], transactions: [tx(11, "2026-10-20", 5000, "WALDORF ASTORIA STATEMENT CREDIT")] };
  assert.deepEqual(creditSuggestions(fixture(), data, today).map((item) => item.credit.name), []);
  assert.deepEqual(creditSuggestions(portfolio, data, today).map((item) => item.credit.name), ["Hilton"]);
});

test("a monthly credit can be worth more in some months (Uber Cash in December)", () => {
  assert.deepEqual(parseAmountOverrides({ 12: 3500, 13: 100, 0: 5, 6: -1, 7: "9", 8: 1999.6 }), { 8: 2000, 12: 3500 });
  assert.equal(parseAmountOverrides({}), null);
  assert.equal(parseAmountOverrides([3500]), null);
  assert.equal(parseAmountOverrides(null), null);

  const uber = { ...byName("Uber Cash"), amountOverrides: { 12: 3500 } };
  assert.equal(creditAmount(uber, new Date(2026, 11, 15, 12)), 3500);
  assert.equal(creditAmount(uber, new Date(2026, 10, 15, 12)), 1500);
  assert.equal(creditAmount({ ...byName("Resy"), amountOverrides: { 12: 50000 } }, new Date(2026, 11, 15, 12)), 10000, "only monthly credits");

  const december = new Date(2026, 11, 3, 12);
  const base = (uses: CreditUse[] = []) => indexPortfolio({ ...fixture(uses), credits: credits.map((item) => (item.id === uber.id ? uber : item)) });
  const partly = base([manualUse(1, "Uber Cash", 11, "2026-12", 1500, "2026-12-01")]);
  const state = creditState(partly, uber, holdings[0], december);
  assert.equal(state.kind, "partial", "$15 of $35 in December");
  assert.equal("amountCents" in state && state.amountCents, 3500);
  assert.equal(creditState(base([manualUse(1, "Uber Cash", 11, "2026-11", 1500, "2026-11-01")]), uber, holdings[0], today).kind, "used", "$15 covers November");
  assert.equal(creditSummary(partly, uber, [holdings[0]], december).remainingCents, 2000);
  const auto = { ...uber, mode: "auto" as const };
  const autoState = creditState(indexPortfolio({ ...base(), credits: [auto] }), auto, holdings[0], december);
  assert.equal(autoState.kind === "used" && autoState.usedCents, 3500);

  // Suggestions are capped at December's amount; To do, reminders and the export show it.
  const data: CardPlaidData = { cards: [card(10, 1)], transactions: [tx(10, "2026-12-02", 3500, "Uber Cash Credit")] };
  const [suggestion] = creditSuggestions(base(), data, december);
  assert.deepEqual([suggestion.amountCents, suggestion.recordCents], [3500, 3500]);
  const lateDecember = new Date(2026, 11, 20, 12);
  const item = dueItems(base(), lateDecember).find((entry) => entry.kind === "credit" && entry.credit.id === uber.id)!;
  assert.match(dueText(base(), item, lateDecember).text, /^Uber Cash \$35 on amex plat/);
  assert.ok(dailyReminder(base(), new Date(2026, 11, 29, 12))!.lines.some((line) => line.startsWith("Uber Cash $35 on 1 amex plat")));
  assert.deepEqual(exportTables(base(), december).credits.find((row) => row[1] === "Uber Cash")!.slice(2, 3), [35]);
});

test("a statement credit early in a new period confirms the previous period's use", () => {
  assert.equal(CARRY_OVER_DAYS, 14);
  const december = new Date(2026, 11, 3, 12);
  const posting = tx(10, "2026-12-02", 1500, "Uber Cash Credit");
  const data: CardPlaidData = { cards: [card(10, 1)], transactions: [posting] };

  // Marked used Nov 30, credited Dec 2: November is confirmed; nothing is suggested for December.
  const marked = fixture([manualUse(1, "Uber Cash", 11, "2026-11", 1500, "2026-11-30")]);
  const checks = creditChecks(marked, data, december);
  assert.equal(checks.current.get(`${byName("Uber Cash").id}:11`), undefined, "December isn't used");
  const november = checks.previous.find((item) => item.credit.name === "Uber Cash")!;
  assert.deepEqual([november.key, november.status, november.postedCents, november.needsCheck], [`${byName("Uber Cash").id}:11:2026-11`, "confirmed", 1500, false]);
  assert.deepEqual(november.postings, [posting]);
  assert.deepEqual(creditSuggestions(marked, data, december), []);
  assert.deepEqual(summarizeCardPlaid(marked, data, december).previousConfirmations.map((item) => item.status), ["confirmed"]);

  // December marked by hand too: the Dec 2 posting was November's, so December is still waiting.
  const both = fixture([manualUse(1, "Uber Cash", 11, "2026-11", 1500, "2026-11-30"), manualUse(2, "Uber Cash", 11, "2026-12", 1500, "2026-12-01")]);
  assert.equal(creditConfirmations(both, data, december).get(`${byName("Uber Cash").id}:11`)!.status, "waiting");

  // November already confirmed by its own posting: the Dec 2 one is December's.
  const confirmed: CardPlaidData = { ...data, transactions: [tx(10, "2026-11-28", 1500, "Uber Cash Credit"), posting] };
  assert.deepEqual(creditSuggestions(marked, confirmed, december).map((item) => [item.transaction.date, item.period.key, item.recordCents]), [["2026-12-02", "2026-12", 1500]]);

  // November not used at all: still suggested for December, once.
  const unused = creditSuggestions(fixture(), data, december);
  assert.deepEqual(unused.map((item) => [item.transaction.date, item.period.key, item.recordCents]), [["2026-12-02", "2026-12", 1500]]);
  assert.deepEqual(creditChecks(fixture(), data, december).previous, []);

  // Only the first CARRY_OVER_DAYS days of the period: a Dec 15 posting is December's.
  const late: CardPlaidData = { ...data, transactions: [tx(10, "2026-12-15", 1500, "Uber Cash Credit")] };
  const midDecember = new Date(2026, 11, 16, 12);
  assert.equal(creditSuggestions(marked, late, midDecember).length, 1);
  const edge: CardPlaidData = { ...data, transactions: [tx(10, "2026-12-14", 1500, "Uber Cash Credit")] };
  assert.equal(creditSuggestions(marked, edge, midDecember).length, 0, "Dec 14 still counts for November");
  assert.deepEqual(creditChecks(marked, edge, midDecember).previous, [], "the previous period is only checked for 14 days");

  // Marked Nov 10, nothing since: a To do check through Dec 14, then it's gone.
  const missing = fixture([manualUse(1, "Uber Cash", 11, "2026-11", 1500, "2026-11-10")]);
  const check = creditChecks(missing, { ...data, transactions: [] }, december).previous[0];
  assert.deepEqual([check.status, check.needsCheck], ["missing", true]);
  assert.deepEqual(checkText(missing, check, december), { label: "Check", name: "Uber Cash credit on amex plat AK2", text: "Uber Cash credit on amex plat AK2 hasn't posted", when: "marked used Nov 10" });
  assert.equal(checkText(missing, { ...check, markedOn: null }, december).when, "Nov ended Nov 30");
  const quiet = indexPortfolio({ ...missing, credits: missing.credits.map((credit) => ({ ...credit, remind: false })) });
  const quietCheck = creditChecks(quiet, { ...data, transactions: [] }, december).previous[0];
  assert.deepEqual([quietCheck.status, quietCheck.needsCheck], ["missing", false], "tracked quietly: never in To do");
  assert.deepEqual(creditChecks(missing, { ...data, transactions: [] }, new Date(2026, 11, 15, 12)).previous, []);
});

test("undated imported uses wait from the period's start and don't become To do checks", () => {
  const hilton = `${byName("Hilton").id}:12`;
  const data: CardPlaidData = { cards: [card(11, 2)], transactions: [] };
  const imported = (extra: Partial<CreditUse> = {}) => fixture([manualUse(1, "Hilton", 12, "2026-Q4", 5000, null, { source: "import", recordedBy: "sheet import", ...extra })]);

  // Q4 began Oct 1, more than CONFIRM_WAIT_DAYS ago: missing on the grid, but no To do check.
  const found = creditConfirmations(imported({ createdAt: "2026-10-20T08:00:00Z" }), data, today).get(hilton)!;
  assert.deepEqual([found.status, found.needsCheck, found.markedOn], ["missing", false, null]);
  assert.equal(creditConfirmations(imported(), data, today).get(hilton)!.needsCheck, false, "no import time: assume the period began before it");
  // Early in the period it's still waiting.
  assert.equal(creditConfirmations(imported(), data, new Date(2026, 9, 5, 12)).get(hilton)!.status, "waiting");
  // A posting anywhere in the period confirms it.
  assert.equal(creditConfirmations(imported(), { ...data, transactions: [tx(11, "2026-10-02", 5000, "Hilton")] }, today).get(hilton)!.status, "confirmed");
  // Imported before the period began (a later re-import can't do that, but a check is then fair), or undated by hand: a check.
  assert.equal(creditConfirmations(imported({ createdAt: "2026-09-15T08:00:00Z" }), data, today).get(hilton)!.needsCheck, true);
  assert.equal(creditConfirmations(imported({ source: "manual" }), data, today).get(hilton)!.needsCheck, true);
  // A dated use alongside: the check counts from that date.
  const mixed = fixture([manualUse(1, "Hilton", 12, "2026-Q4", 2500, null, { source: "import" }), manualUse(2, "Hilton", 12, "2026-Q4", 2500, "2026-10-30")]);
  const both = creditConfirmations(mixed, data, today).get(hilton)!;
  assert.deepEqual([both.status, both.markedOn], ["waiting", "2026-10-30"]);
});
