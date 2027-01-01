/**
 * What Plaid data adds to the card pages: balances and payments due, welcome-bonus spend
 * progress, suggested statement-credit uses and annual fee postings. Pure functions over
 * plain rows; the browser loads them (app/lib/finance-data.ts) and the reminder cron uses the
 * payment part. Every function copes with a card that isn't linked to Plaid (it returns null
 * or nothing).
 *
 * Amounts are integer cents with Cardfolio's transaction sign: positive = money into the card
 * account (payments, refunds, statement credits), negative = purchases and fees. Balances are
 * as Plaid reports them (a card's current balance is the positive amount owed).
 */
import { creditAmount, creditPeriod, creditState, eligibleHoldings, type Period } from "./credits.ts";
import { addDays, daysBetween, isoDate, parseDate } from "./dates.ts";
import type { Account, Credit, CreditUse, Holding, Portfolio } from "./model.ts";
import { bonusStatus } from "./stats.ts";

/** One transaction on a linked card, with only what these features need. */
export type CardTransaction = {
  id: number;
  plaidAccountId: number;
  date: string;
  amountCents: number;
  name: string;
  merchantName: string | null;
  pending: boolean;
  categoryPrimary: string | null;
  categoryDetailed: string | null;
};

/** A Plaid credit card linked to a Cardfolio account (plaid_accounts.account_id). */
export type LinkedCard = {
  plaidAccountId: number;
  accountId: number;
  currentCents: number | null;
  limitCents: number | null;
  statementCents: number | null;
  statementDate: string | null;
  minimumCents: number | null;
  dueDate: string | null;
  lastPaymentCents: number | null;
  lastPaymentDate: string | null;
  overdue: boolean | null;
  /** When Plaid last reported balances (ISO timestamp). */
  updatedAt: string | null;
  /** False while Plaid is still fetching the login's older history; null if unknown. */
  historyComplete: boolean | null;
  /** Date of the oldest transaction Cardfolio has for this card (null: none; undefined: not loaded). */
  firstTransactionDate?: string | null;
};

export type CardPlaidData = { cards: LinkedCard[]; transactions: CardTransaction[] };

const normalize = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const textOf = (transaction: Pick<CardTransaction, "name" | "merchantName">) => normalize(`${transaction.merchantName || ""} ${transaction.name}`);
/** Whole-word (or whole-phrase) match on normalized text. */
const hasPhrase = (text: string, phrase: string) => text.includes(` ${normalize(phrase).trim()} `);

/** The Plaid card linked to a Cardfolio account, if any (the first one if several are). */
export function linkedCard(data: CardPlaidData, accountId: number) {
  return data.cards.find((card) => card.accountId === accountId) || null;
}

// ---------- payments ----------

/** How many days before the due date an unpaid statement shows in To do. */
export const PAYMENT_WINDOW_DAYS = 5;
/** Ignore leftovers under $1 (rounding, small adjustments); also the slack when matching amounts. */
const PAYMENT_TOLERANCE_CENTS = 100;

/** A payment to the card: money in that Plaid categorizes as a loan payment or that says "payment". */
export function isCardPayment(transaction: CardTransaction) {
  if (transaction.amountCents <= 0) return false;
  if ((transaction.categoryDetailed || "").startsWith("LOAN_PAYMENTS") || transaction.categoryPrimary === "LOAN_PAYMENTS") return true;
  const text = textOf(transaction);
  return ["payment", "autopay", "autopymt", "pymt", "thank you"].some((word) => hasPhrase(text, word));
}

export type PaymentStatus = {
  balanceCents: number | null;
  limitCents: number | null;
  statementCents: number | null;
  statementDate: string | null;
  minimumCents: number | null;
  dueDate: string | null;
  /** Days until the due date (negative once it's passed); null without a due date. */
  daysLeft: number | null;
  /** Paid since the statement closed: the larger of Plaid's last payment and payment transactions. */
  paidCents: number;
  /** What's left of the statement balance. */
  remainingCents: number;
  overdue: boolean;
  /** An unpaid statement balance due within PAYMENT_WINDOW_DAYS (or a few days past). */
  needsPayment: boolean;
  lastPaymentCents: number | null;
  lastPaymentDate: string | null;
};

export function paymentStatus(card: LinkedCard, transactions: CardTransaction[], today: Date): PaymentStatus {
  const statementDate = card.statementDate;
  const fromTransactions = statementDate
    ? transactions.filter((item) => item.plaidAccountId === card.plaidAccountId && item.date > statementDate && isCardPayment(item))
      .reduce((total, item) => total + item.amountCents, 0)
    : 0;
  const fromLiabilities = statementDate && card.lastPaymentDate && card.lastPaymentDate > statementDate ? card.lastPaymentCents || 0 : 0;
  const paidCents = Math.max(fromTransactions, fromLiabilities);
  const statementCents = card.statementCents;
  const remainingCents = statementCents && statementCents > 0 ? Math.max(0, statementCents - paidCents) : 0;
  const due = parseDate(card.dueDate);
  const daysLeft = due ? daysBetween(today, due) : null;
  // Plaid's is_overdue only clears on the next liabilities refresh; once the minimum is paid, stop calling it overdue.
  const overdue = card.overdue === true && paidCents < Math.max(card.minimumCents ?? 0, PAYMENT_TOLERANCE_CENTS);
  const needsPayment = !overdue && remainingCents >= PAYMENT_TOLERANCE_CENTS && daysLeft !== null && daysLeft <= PAYMENT_WINDOW_DAYS && daysLeft >= -3;
  return {
    balanceCents: card.currentCents, limitCents: card.limitCents, statementCents, statementDate,
    minimumCents: card.minimumCents, dueDate: card.dueDate, daysLeft, paidCents, remainingCents, overdue, needsPayment,
    lastPaymentCents: card.lastPaymentCents, lastPaymentDate: card.lastPaymentDate,
  };
}

/** Linked open cards with a payment to make soon or overdue, for To do and reminders. */
export function paymentsDue(portfolio: Portfolio, data: CardPlaidData, today: Date) {
  const result: { account: Account; payment: PaymentStatus }[] = [];
  const seen = new Set<number>();
  for (const card of data.cards) {
    const account = portfolio.account(card.accountId);
    if (!account || account.status !== "open" || seen.has(account.id)) continue;
    seen.add(account.id);
    const payment = paymentStatus(card, data.transactions, today);
    if (payment.overdue || payment.needsPayment) result.push({ account, payment });
  }
  return result;
}

// ---------- welcome bonus spend ----------

const NOT_SPEND_CATEGORIES = new Set(["BANK_FEES", "TRANSFER_OUT", "TRANSFER_IN", "LOAN_PAYMENTS"]);
const NOT_SPEND_PHRASES = ["annual fee", "membership fee", "interest charge", "late fee", "late payment fee", "cash advance", "balance transfer", "foreign transaction fee"];

/**
 * Whether a transaction counts toward a welcome bonus: a posted purchase (money out), not a
 * fee, interest, cash advance or transfer. Pending purchases are counted separately because
 * they can still change or drop off; refunds and statement credits aren't subtracted.
 */
export function isBonusSpend(transaction: CardTransaction) {
  if (transaction.amountCents >= 0) return false;
  if (transaction.categoryPrimary && NOT_SPEND_CATEGORIES.has(transaction.categoryPrimary)) return false;
  const text = textOf(transaction);
  return !NOT_SPEND_PHRASES.some((phrase) => hasPhrase(text, phrase));
}

export type BonusProgress = {
  targetCents: number;
  /** Posted purchases from approval through the deadline. */
  spentCents: number;
  pendingCents: number;
  /** Still to spend (0 once the target is met). */
  leftCents: number;
  deadline: Date;
  daysLeft: number;
  met: boolean;
  /**
   * Set when Plaid's history might not reach back to approval: the date the card's
   * transactions start (or "none" when there are none yet), or "loading" while Plaid is
   * still fetching older history.
   */
  historyGap: string | "none" | "loading" | null;
};

/** Grace before warning that history starts after approval (a first purchase can take a while). */
const HISTORY_GRACE_DAYS = 14;

/** Bonus spend so far on a linked card, or null without a linked card or an open spend target. */
export function bonusProgress(account: Account, card: LinkedCard | null, transactions: CardTransaction[], today: Date): BonusProgress | null {
  const status = bonusStatus(account, today);
  const targetCents = account.bonus?.spendCents || 0;
  if (!status || !card || !targetCents || !account.approvedOn) return null;
  const from = account.approvedOn;
  const to = isoDate(status.deadline);
  let spentCents = 0;
  let pendingCents = 0;
  for (const item of transactions) {
    if (item.plaidAccountId !== card.plaidAccountId || item.date < from || item.date > to || !isBonusSpend(item)) continue;
    if (item.pending) pendingCents -= item.amountCents;
    else spentCents -= item.amountCents;
  }
  let historyGap: BonusProgress["historyGap"] = null;
  if (card.historyComplete === false) historyGap = "loading";
  else if (card.firstTransactionDate === null) historyGap = "none";
  else if (card.firstTransactionDate && card.firstTransactionDate > isoDate(addDays(parseDate(from)!, HISTORY_GRACE_DAYS))) historyGap = card.firstTransactionDate;
  return {
    targetCents, spentCents, pendingCents, leftCents: Math.max(0, targetCents - spentCents),
    deadline: status.deadline, daysLeft: status.daysLeft, met: spentCents >= targetCents, historyGap,
  };
}

// ---------- annual fees ----------

const FEE_PHRASES = ["annual fee", "membership fee", "annual membership"];
const NOT_ANNUAL_FEE = ["foreign transaction", "late fee", "late payment", "returned payment"];

export function isAnnualFee(transaction: Pick<CardTransaction, "name" | "merchantName">) {
  const text = textOf(transaction);
  return FEE_PHRASES.some((phrase) => hasPhrase(text, phrase)) && !NOT_ANNUAL_FEE.some((phrase) => hasPhrase(text, phrase));
}

export type FeePosting = { date: string; amountCents: number; pending: boolean; refundedOn: string | null };

/** How far back to look for the latest annual fee posting. */
export const FEE_LOOKBACK_DAYS = 400;

/** The latest annual fee charged on a linked card in the last ~13 months, with a later refund if any. */
export function latestFeePosting(card: LinkedCard | null, transactions: CardTransaction[], today: Date): FeePosting | null {
  if (!card) return null;
  const since = isoDate(addDays(today, -FEE_LOOKBACK_DAYS));
  const fees = transactions.filter((item) => item.plaidAccountId === card.plaidAccountId && item.date >= since && isAnnualFee(item))
    .sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id);
  const charge = fees.filter((item) => item.amountCents < 0).pop();
  if (!charge) return null;
  const refund = fees.find((item) => item.amountCents > 0 && item.date >= charge.date && Math.abs(item.amountCents + charge.amountCents) <= PAYMENT_TOLERANCE_CENTS);
  return { date: charge.date, amountCents: -charge.amountCents, pending: charge.pending, refundedOn: refund?.date ?? null };
}

// ---------- statement credit suggestions ----------

/**
 * Keywords for credits whose bank description doesn't simply repeat the credit's name. Each
 * entry applies when the credit's name matches `test`: a transaction matches when its merchant
 * or description contains any of `phrases` and none of `unless`. `exact` lists whole
 * descriptions that are the credit itself even without a "credit" word (Amex posts the
 * Business Platinum Hilton credit as just "Hilton").
 */
const CREDIT_ALIASES: { test: RegExp; phrases: string[]; unless?: string[]; exact?: string[] }[] = [
  { test: /uber\s*one/i, phrases: ["uber one"] },
  { test: /uber/i, phrases: ["uber"], unless: ["uber one"] },
  { test: /digital\s+entertainment|entertainment/i, phrases: ["digital entertainment", "entertainment credit"] },
  { test: /airline/i, phrases: ["airline"] },
  // Amex posts the Platinum's Fine Hotels credit as "Platinum Lodging Credit" (since December
  // 2026), before that as "Platinum Hotel Credit" (and older ones as
  // "AMEX Fine Hotels andAmexTravel.com").
  { test: /fine\s+hotels|\bfhr\b|hotel\s+collection/i, phrases: ["fine hotels", "fhr", "hotel collection", "amex travel hotel", "hotel credit", "lodging credit"] },
  { test: /hilton/i, phrases: ["hilton"], exact: ["hilton"] },
  { test: /walmart/i, phrases: ["walmart"] },
  { test: /clear/i, phrases: ["clear", "clearme", "clear plus"] },
  { test: /global\s+entry|tsa|precheck/i, phrases: ["global entry", "tsa", "precheck", "trusted traveler"] },
  { test: /wireless/i, phrases: ["wireless"] },
  { test: /dining/i, phrases: ["dining credit", "grubhub", "cheesecake factory", "goldbelly", "wine com", "five guys"] },
  { test: /saks/i, phrases: ["saks"] },
];

/** Words that don't identify a credit on their own. */
const GENERIC_WORDS = new Set(["credit", "credits", "statement", "amex", "american", "express", "the", "and", "of", "for", "on", "a", "monthly", "quarterly", "annual", "yearly", "benefit", "bonus", "purchase", "purchases"]);

/** Words in a description that say it's a statement credit rather than a merchant refund. */
const CREDIT_SIGNALS = ["credit", "amex", "reimbursement", "statement credit", "offer", "benefit"];

/** A credit's own match keywords (Settings → Card types and credits): comma-separated phrases. */
export function matchKeywordList(value: string | null | undefined) {
  return [...new Set((value || "").split(",").map((phrase) => normalize(phrase).trim()).filter(Boolean))];
}

type CreditText = Pick<Credit, "name"> & Partial<Pick<Credit, "matchKeywords">>;

/**
 * The keyword phrases for a credit: a curated alias when one fits the name (Uber, airline,
 * digital entertainment...), otherwise the credit's own name without generic words
 * ("Dell" → "dell", "lululemon credit" → "lululemon", "Hilton" → "hilton"). The credit's own
 * match keywords (`matchKeywords`) are added to those, never replace them; an alias's `unless`
 * words still rule a posting out.
 */
export function creditKeywords(credit: CreditText): { phrases: string[]; unless: string[]; exact: string[] } {
  const own = matchKeywordList(credit.matchKeywords);
  const withOwn = (phrases: string[]) => [...phrases, ...own.filter((phrase) => !phrases.includes(phrase))];
  const alias = CREDIT_ALIASES.find((entry) => entry.test.test(credit.name));
  if (alias) return { phrases: withOwn(alias.phrases), unless: alias.unless || [], exact: alias.exact || [] };
  const words = normalize(credit.name).trim().split(" ").filter((word) => word && !GENERIC_WORDS.has(word) && !/^\d+$/.test(word));
  return { phrases: withOwn(words.length ? [words.join(" ")] : []), unless: [], exact: [] };
}

/** Whether a matching posting reads as a statement credit (not possibly an ordinary refund). */
function looksLikeCredit(credit: CreditText, transaction: Pick<CardTransaction, "name" | "merchantName">) {
  const text = textOf(transaction);
  return CREDIT_SIGNALS.some((signal) => hasPhrase(text, signal))
    || creditKeywords(credit).exact.some((phrase) => normalize(transaction.name) === normalize(phrase));
}

/** How closely a transaction's text matches a credit: the longest matching phrase, or 0. */
export function creditMatchScore(credit: CreditText, transaction: Pick<CardTransaction, "name" | "merchantName">) {
  const { phrases, unless } = creditKeywords(credit);
  const text = textOf(transaction);
  if (unless.some((phrase) => hasPhrase(text, phrase))) return 0;
  return phrases.filter((phrase) => hasPhrase(text, phrase)).reduce((best, phrase) => Math.max(best, phrase.length), 0);
}

/** A statement credit is never much bigger than the credit itself; bigger is a refund. */
const MAX_AMOUNT_RATIO = 2.5;

/** The card product held on an account on a date (on a product-change day, the new one). */
function holdingOn(portfolio: Portfolio, accountId: number, date: string) {
  return portfolio.holdingsOf(accountId).findLast((item) => {
    const end = portfolio.holdingEnd(item);
    return item.startedOn <= date && (!end || end >= date);
  }) || null;
}

/** Whether a transaction could be a statement credit at all (money in, not a payment or fee refund). */
function couldBeCredit(transaction: CardTransaction) {
  return transaction.amountCents > 0 && !isCardPayment(transaction) && !isAnnualFee(transaction);
}

/**
 * The tracked credit of the card a money-in transaction best matches by text, no bigger than
 * MAX_AMOUNT_RATIO × the credit. Each transaction belongs to at most one credit.
 */
function creditForPosting(portfolio: Portfolio, holding: Holding, transaction: CardTransaction) {
  let best: { credit: Credit; score: number } | null = null;
  const date = parseDate(transaction.date) ?? new Date();
  for (const credit of portfolio.credits) {
    if (credit.productId !== holding.productId || credit.mode !== "track") continue;
    if (transaction.amountCents > creditAmount(credit, date) * MAX_AMOUNT_RATIO) continue;
    const score = creditMatchScore(credit, transaction);
    if (score > (best?.score ?? 0)) best = { credit, score };
  }
  return best?.credit ?? null;
}

// ---------- statement credits that post after their period ends ----------

/**
 * How long into a new period a statement credit may still belong to the previous one: a credit
 * used on Nov 30 is often credited on Dec 2.
 */
export const CARRY_OVER_DAYS = 14;

/** The period before `period` for a credit's cadence. */
function previousPeriod(credit: Credit, period: Period, approvedOn: string | null | undefined) {
  return creditPeriod(credit.cadence, addDays(period.start, -1), approvedOn);
}

const byHandCents = (uses: CreditUse[]) => uses.reduce((total, use) => total + (use.source === "plaid" ? 0 : use.amountCents), 0);
const byDate = (left: CardTransaction, right: CardTransaction) => left.date.localeCompare(right.date) || left.id - right.id;
const sumCents = (transactions: CardTransaction[]) => transactions.reduce((total, transaction) => total + transaction.amountCents, 0);

type PostingMatch = { transaction: CardTransaction; credit: Credit; holding: Holding };
type Carried = { credit: Credit; holding: Holding; period: Period };

/**
 * Every money-in posting on a linked card that matches a tracked credit (see postingMatch),
 * grouped by `${creditId}:${holdingId}`, oldest first. Pending postings are included.
 */
function matchedPostings(portfolio: Portfolio, data: CardPlaidData) {
  const accountOf = new Map(data.cards.map((card) => [card.plaidAccountId, card.accountId]));
  const groups = new Map<string, PostingMatch[]>();
  for (const transaction of [...data.transactions].sort(byDate)) {
    const accountId = accountOf.get(transaction.plaidAccountId);
    if (accountId === undefined || !couldBeCredit(transaction)) continue;
    const match = postingMatch(portfolio, accountId, transaction);
    if (!match) continue;
    const key = `${match.credit.id}:${match.holding.id}`;
    groups.set(key, [...(groups.get(key) || []), { transaction, ...match }]);
  }
  return groups;
}

/**
 * Postings in the first CARRY_OVER_DAYS days of a period that belong to the previous period:
 * the credit (the posting's best match) was marked used by hand there, and what the bank
 * posted in that period doesn't cover it yet. Such a posting confirms the previous period's
 * use and is neither suggested for nor counted in the new period. Keyed by transaction id.
 */
function carriedPostings(portfolio: Portfolio, groups: Map<string, PostingMatch[]>) {
  const carried = new Map<number, Carried>();
  for (const matches of groups.values()) {
    const { credit, holding } = matches[0];
    if (portfolio.optedOut(credit.id, holding.id)) continue;
    const approvedOn = portfolio.account(holding.accountId)?.approvedOn;
    const postings = matches.map((match) => match.transaction);
    // What's been posted for each previous period so far: in the period, plus carried.
    const posted = new Map<string, number>();
    for (const transaction of postings) {
      const date = parseDate(transaction.date);
      if (!date) continue;
      const period = creditPeriod(credit.cadence, date, approvedOn);
      if (daysBetween(period.start, date) >= CARRY_OVER_DAYS) continue;
      const previous = previousPeriod(credit, period, approvedOn);
      const byHand = byHandCents(portfolio.usesFor(credit.id, holding.id, previous.key));
      if (byHand <= 0) continue;
      const from = isoDate(previous.start);
      const to = isoDate(previous.end);
      const sofar = posted.get(previous.key) ?? sumCents(postings.filter((item) => item.date >= from && item.date <= to && !carried.has(item.id)));
      const left = byHand - sofar;
      if (left <= 0 || transaction.amountCents > left + PAYMENT_TOLERANCE_CENTS) {
        posted.set(previous.key, sofar);
        continue;
      }
      posted.set(previous.key, sofar + transaction.amountCents);
      carried.set(transaction.id, { credit, holding, period: previous });
    }
  }
  return carried;
}

export type CreditSuggestion = {
  /** Stable id for dismissals: transaction and credit. */
  key: string;
  transaction: CardTransaction;
  credit: Credit;
  holding: Holding;
  period: Period;
  /** The credit's amount in that period (see creditAmount). */
  amountCents: number;
  /** What the credit's use would be after accepting (existing use plus this posting, capped). */
  recordCents: number;
  /** No "credit"/"Amex"-style word in the description: might be an ordinary refund. */
  maybeRefund: boolean;
};

export const suggestionKey = (transactionId: number, creditId: number) => `${transactionId}:${creditId}`;

/**
 * Suggested credit uses: posted money-in transactions on a linked card whose description
 * matches one of the card's tracked credits (not "always used" or "not using"), dated in the credit's current period, no bigger than
 * MAX_AMOUNT_RATIO × the credit, on a credit not already used up this period. Each
 * transaction suggests at most one credit (the best text match). `handled` holds keys a
 * person dismissed or accepted; a transaction is also skipped when a Plaid-sourced use in
 * that period is dated on or after it (it was accepted on another device), when it fits in
 * what's left of a use marked by hand (the bank confirming that use), or when it belongs to the
 * previous period (see carriedPostings). A posting early in a period for a credit whose
 * previous period wasn't used at all is still suggested for the current period (whether it was
 * really last period's is the owner's call); it's counted once, for the current period.
 */
export function creditSuggestions(portfolio: Portfolio, data: CardPlaidData, today: Date, handled: ReadonlySet<string> = new Set(),
  carried: ReadonlyMap<number, Carried> = carriedPostings(portfolio, matchedPostings(portfolio, data))): CreditSuggestion[] {
  const suggestions: CreditSuggestion[] = [];
  const cards = new Map(data.cards.map((card) => [card.plaidAccountId, card]));
  const eligible = new Map<number, Set<number>>();
  const eligibleFor = (credit: Credit) => {
    if (!eligible.has(credit.id)) eligible.set(credit.id, new Set(eligibleHoldings(portfolio, credit, today).map((holding) => holding.id)));
    return eligible.get(credit.id)!;
  };
  // Running totals so two postings for one credit don't both claim the full amount.
  const pendingUse = new Map<string, number>();
  // What's left of uses marked by hand for postings to account for, by credit, card and period.
  const byHandLeft = new Map<string, number>();
  const transactions = [...data.transactions].sort((left, right) => left.date.localeCompare(right.date) || left.id - right.id);
  for (const transaction of transactions) {
    if (transaction.pending || !couldBeCredit(transaction) || carried.has(transaction.id)) continue;
    const card = cards.get(transaction.plaidAccountId);
    if (!card) continue;
    const date = parseDate(transaction.date);
    if (!date) continue;
    // Newest match: on a product-change day the old holding ends and the new one starts on that date.
    const holding = holdingOn(portfolio, card.accountId, transaction.date);
    if (!holding) continue;
    const account = portfolio.account(holding.accountId);
    const credit = creditForPosting(portfolio, holding, transaction);
    // A dismissed match stays dismissed; the transaction doesn't fall through to another credit.
    if (!credit || handled.has(suggestionKey(transaction.id, credit.id))) continue;
    if (!eligibleFor(credit).has(holding.id)) continue;
    const state = creditState(portfolio, credit, holding, today);
    if (state.kind === "off") continue;
    // Only the current period: that's what the grid shows and what a tap records.
    const period = creditPeriod(credit.cadence, date, account?.approvedOn);
    if (period.key !== state.period.key) continue;
    if (state.uses.some((use) => use.source === "plaid" && use.usedOn && use.usedOn >= transaction.date)) continue;
    const useKey = `${credit.id}:${holding.id}:${period.key}`;
    // Postings that fit in what was marked used by hand are the bank confirming it (see
    // creditConfirmations), not more use to add on top.
    const byHand = byHandLeft.get(useKey) ?? state.uses.reduce((total, use) => total + (use.source === "plaid" ? 0 : use.amountCents), 0);
    if (transaction.amountCents <= byHand + PAYMENT_TOLERANCE_CENTS && byHand > 0) {
      byHandLeft.set(useKey, byHand - transaction.amountCents);
      continue;
    }
    byHandLeft.set(useKey, byHand);
    const usedCents = pendingUse.get(useKey) ?? state.usedCents;
    if (usedCents >= state.amountCents) continue;
    const recordCents = Math.min(state.amountCents, usedCents + transaction.amountCents);
    pendingUse.set(useKey, recordCents);
    suggestions.push({
      key: suggestionKey(transaction.id, credit.id), transaction, credit, holding, period: state.period, amountCents: state.amountCents, recordCents,
      maybeRefund: !looksLikeCredit(credit, transaction),
    });
  }
  return suggestions;
}

// ---------- confirming credits marked used by hand ----------

/** How long after a credit is marked used its statement credit may take to show up. */
export const CONFIRM_WAIT_DAYS = 10;

export type CreditConfirmation = {
  /** Dismissals and React keys: credit, card product and period. */
  key: string;
  credit: Credit;
  holding: Holding;
  period: Period;
  /**
   * confirmed: the bank shows a matching statement credit in the period (or in the first
   * CARRY_OVER_DAYS days of the next). waiting: marked used less than CONFIRM_WAIT_DAYS ago,
   * nothing yet. missing: nothing posted since. A use without a date (from the sheet import)
   * counts as marked on the period's first day.
   */
  status: "confirmed" | "waiting" | "missing";
  /**
   * Whether a "missing" credit belongs in To do as a Check. Not when the credit is tracked
   * quietly (Remind off: never in To do), nor when every use marked by hand
   * is an undated sheet import in a period that began before the import: the sheet only said
   * the credit was used, so there's nothing to check against.
   */
  needsCheck: boolean;
  /** What's recorded as used this period (all sources). */
  recordedCents: number;
  /** What the bank credited for it, pending postings included. */
  postedCents: number;
  postings: CardTransaction[];
  /** The latest day it was marked used by hand (null when no use has a date). */
  markedOn: string | null;
};

/** An undated sheet-import use saved after its period began (no save time: assume it was). */
const importedAfterStart = (use: CreditUse, period: Period) =>
  use.source === "import" && !use.usedOn && (!use.createdAt || isoDate(period.start) < use.createdAt.slice(0, 10));

/** The bank check of one credit on one card in one period, from its uses and matching postings. */
function confirmationFor(credit: Credit, holding: Holding, period: Period, uses: CreditUse[], postings: CardTransaction[], today: Date): CreditConfirmation | null {
  const byHand = uses.filter((use) => use.source !== "plaid");
  if (!byHand.length) return null;
  const postedCents = sumCents(postings);
  const markedOn = byHand.map((use) => use.usedOn).filter((date): date is string => Boolean(date)).sort().at(-1) ?? null;
  const waitFrom = parseDate(markedOn) ?? period.start;
  const status = postedCents > 0 ? "confirmed" : daysBetween(waitFrom, today) < CONFIRM_WAIT_DAYS ? "waiting" : "missing";
  return {
    key: confirmationKey(credit.id, holding.id, period.key), credit, holding, period, status,
    needsCheck: status === "missing" && credit.remind && !byHand.every((use) => importedAfterStart(use, period)),
    recordedCents: uses.reduce((total, use) => total + use.amountCents, 0), postedCents, postings, markedOn,
  };
}

export const confirmationKey = (creditId: number, holdingId: number, periodKey: string) => `${creditId}:${holdingId}:${periodKey}`;

/**
 * The credit a money-in posting on an account confirms, and the card product it's for: the
 * best match among the credits of the product held that day, or else of an earlier product on
 * the account (a statement credit can post after an upgrade or downgrade, or after closing).
 */
function postingMatch(portfolio: Portfolio, accountId: number, transaction: CardTransaction) {
  const held = portfolio.holdingsOf(accountId).filter((holding) => holding.startedOn <= transaction.date);
  for (let index = held.length - 1; index >= 0; index--) {
    const credit = creditForPosting(portfolio, held[index], transaction);
    if (credit) return { credit, holding: held[index] };
  }
  return null;
}

/**
 * Checks credits marked used by hand (or imported) on linked cards against the statement
 * credits the bank posted: for each tracked credit whose current period has a use that didn't
 * come from Plaid, the matching money-in postings on that account in that period, across all
 * the Plaid cards linked to it (each posting counts for one credit, see postingMatch). Postings
 * early in the period that belong to the previous one (see carriedPostings) don't count, and
 * postings early in the next period can count for this one. Uses accepted from a bank
 * suggestion are confirmed by definition and skipped, as are accounts whose older history Plaid
 * is still fetching.
 *
 * `current` is keyed by `${creditId}:${holdingId}` (what the grid shows). `previous` lists the
 * previous period's checks for CARRY_OVER_DAYS days after it ends, while its statement credits
 * may still post; only To do uses them.
 */
export function creditChecks(portfolio: Portfolio, data: CardPlaidData, today: Date, groups = matchedPostings(portfolio, data), carried = carriedPostings(portfolio, groups)) {
  const current = new Map<string, CreditConfirmation>();
  const previous: CreditConfirmation[] = [];
  const cardsByAccount = new Map<number, LinkedCard[]>();
  for (const card of data.cards) cardsByAccount.set(card.accountId, [...(cardsByAccount.get(card.accountId) || []), card]);
  /** The postings that count for a period: dated in it and not carried back, or carried to it. */
  const postingsIn = (credit: Credit, holding: Holding, period: Period) => {
    const from = isoDate(period.start);
    const to = isoDate(period.end);
    return (groups.get(`${credit.id}:${holding.id}`) || []).map((match) => match.transaction).filter((transaction) => {
      const back = carried.get(transaction.id);
      return back ? back.period.key === period.key : transaction.date >= from && transaction.date <= to;
    }).sort(byDate);
  };
  for (const [accountId, cards] of cardsByAccount) {
    if (cards.some((card) => card.historyComplete === false)) continue;
    const approvedOn = portfolio.account(accountId)?.approvedOn;
    for (const holding of portfolio.holdingsOf(accountId)) {
      for (const credit of portfolio.credits) {
        if (credit.productId !== holding.productId || credit.mode !== "track") continue;
        const state = creditState(portfolio, credit, holding, today);
        if (state.kind === "off") continue;
        if (state.kind === "used" || state.kind === "partial") {
          const found = confirmationFor(credit, holding, state.period, state.uses, postingsIn(credit, holding, state.period), today);
          if (found) current.set(`${credit.id}:${holding.id}`, found);
        }
        if (daysBetween(state.period.start, today) >= CARRY_OVER_DAYS) continue;
        const before = previousPeriod(credit, state.period, approvedOn);
        const found = confirmationFor(credit, holding, before, portfolio.usesFor(credit.id, holding.id, before.key), postingsIn(credit, holding, before), today);
        if (found) previous.push(found);
      }
    }
  }
  return { current, previous };
}

/** The current period's bank checks, keyed by `${creditId}:${holdingId}` (see creditChecks). */
export function creditConfirmations(portfolio: Portfolio, data: CardPlaidData, today: Date): Map<string, CreditConfirmation> {
  return creditChecks(portfolio, data, today).current;
}

// ---------- everything for one card ----------

export type CardPlaidSummary = {
  card: LinkedCard;
  payment: PaymentStatus;
  bonus: BonusProgress | null;
  fee: FeePosting | null;
  suggestions: CreditSuggestion[];
};

export type CardPlaidView = {
  byAccount: Map<number, CardPlaidSummary>;
  suggestions: CreditSuggestion[];
  /** Credits marked used by hand on linked cards, checked against the bank (`${creditId}:${holdingId}`). */
  confirmations: Map<string, CreditConfirmation>;
  /** The previous period's checks while its statement credits may still post (for To do only). */
  previousConfirmations: CreditConfirmation[];
  payments: { account: Account; payment: PaymentStatus }[];
};

export function summarizeCardPlaid(portfolio: Portfolio, data: CardPlaidData, today: Date, handled: ReadonlySet<string> = new Set()): CardPlaidView {
  const groups = matchedPostings(portfolio, data);
  const carried = carriedPostings(portfolio, groups);
  const suggestions = creditSuggestions(portfolio, data, today, handled, carried);
  const checks = creditChecks(portfolio, data, today, groups, carried);
  const byAccount = new Map<number, CardPlaidSummary>();
  for (const card of data.cards) {
    const account = portfolio.account(card.accountId);
    if (!account || byAccount.has(account.id)) continue;
    byAccount.set(account.id, {
      card,
      payment: paymentStatus(card, data.transactions, today),
      bonus: bonusProgress(account, card, data.transactions, today),
      fee: latestFeePosting(card, data.transactions, today),
      suggestions: suggestions.filter((suggestion) => suggestion.holding.accountId === account.id),
    });
  }
  return { byAccount, suggestions, confirmations: checks.current, previousConfirmations: checks.previous, payments: paymentsDue(portfolio, data, today) };
}
