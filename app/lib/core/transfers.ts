/**
 * Transfers between the household's own accounts (Plaid Phase 3): a card payment or a move of
 * money shows up twice, as money out of one account ("PAYMENT TO CHASE CARD" on checking) and
 * money in on another (the card's "AUTOPAY PAYMENT - THANK YOU"). The sync pairs them up after
 * each pass (db/transfers.ts) and links both rows (transactions.transfer_transaction_id); cash
 * flow never counts a linked transaction (cashFlowSide in finance.ts).
 *
 * Pure matching only: no database code. Amounts follow Cardfolio's sign (positive = money in).
 */

/** Plaid personal_finance_category primaries that are transfers or card payments. */
export const TRANSFER_PLAID_PRIMARIES = ["TRANSFER_IN", "TRANSFER_OUT", "LOAN_PAYMENTS"] as const;

/**
 * Words in a bank description that mark a payment or transfer. Lowercase; matched as substrings of
 * the merchant name and description. "thank you" catches "AUTOPAY PAYMENT - THANK YOU".
 */
export const TRANSFER_KEYWORDS = ["payment", "pymt", "autopay", "transfer", "xfer", "thank you", "zelle"] as const;

/** How many days apart the two sides may post (ACH takes a few business days, plus a weekend). */
export const TRANSFER_WINDOW_DAYS = 5;

export type TransferCandidate = {
  id: number;
  plaidAccountId: number;
  /** Posted date, YYYY-MM-DD. */
  date: string;
  /** Positive = money in, negative = money out. */
  amountCents: number;
  name: string;
  merchantName: string | null;
  pending: boolean;
  plaidPrimary: string | null;
  /** The kind of the transaction's household category, when it has one. */
  categoryKind: "income" | "expense" | "transfer" | null;
  /** Already linked to another transaction. */
  transferId: number | null;
  /** A person unlinked it: never link it again automatically. */
  transferDismissed: boolean;
};

/** Whether a transaction looks like one side of a transfer or card payment (by category, Plaid's category or its description). */
export function looksLikeTransfer(transaction: Pick<TransferCandidate, "name" | "merchantName" | "plaidPrimary" | "categoryKind">) {
  if (transaction.categoryKind === "transfer") return true;
  if (transaction.plaidPrimary && (TRANSFER_PLAID_PRIMARIES as readonly string[]).includes(transaction.plaidPrimary)) return true;
  const text = `${transaction.merchantName || ""} ${transaction.name}`.toLowerCase();
  return TRANSFER_KEYWORDS.some((word) => text.includes(word));
}

/** Whole days between two YYYY-MM-DD dates (absolute). */
function dayGap(left: string, right: string) {
  return Math.abs(Date.parse(`${left}T00:00:00Z`) - Date.parse(`${right}T00:00:00Z`)) / 86_400_000;
}

export type TransferPair = { outId: number; inId: number };

/**
 * Pairs money out of one account with the same amount coming into another within
 * TRANSFER_WINDOW_DAYS. Both sides must look like a transfer (looksLikeTransfer), be posted (not
 * pending), not be linked already and not have been unlinked by a person. Each transaction is used
 * once. When several pairings are possible, the closest dates win, then a money-in on or after the
 * money-out (payments post on the card after leaving checking), then the oldest money-out, then
 * the lowest ids, so the result doesn't depend on the input order.
 */
export function matchTransfers(transactions: readonly TransferCandidate[], windowDays = TRANSFER_WINDOW_DAYS): TransferPair[] {
  const open = transactions.filter((transaction) => !transaction.pending && transaction.transferId === null && !transaction.transferDismissed
    && transaction.amountCents !== 0 && looksLikeTransfer(transaction));
  const incoming = new Map<number, TransferCandidate[]>();
  for (const transaction of open) {
    if (transaction.amountCents <= 0) continue;
    const list = incoming.get(transaction.amountCents) ?? [];
    list.push(transaction);
    incoming.set(transaction.amountCents, list);
  }
  const options: { out: TransferCandidate; in: TransferCandidate; gap: number; before: number }[] = [];
  for (const out of open) {
    if (out.amountCents >= 0) continue;
    for (const candidate of incoming.get(-out.amountCents) ?? []) {
      if (candidate.plaidAccountId === out.plaidAccountId) continue;
      const gap = dayGap(out.date, candidate.date);
      if (gap > windowDays) continue;
      options.push({ out, in: candidate, gap, before: candidate.date < out.date ? 1 : 0 });
    }
  }
  options.sort((left, right) => left.gap - right.gap || left.before - right.before
    || left.out.date.localeCompare(right.out.date) || left.out.id - right.out.id || left.in.id - right.in.id);
  const used = new Set<number>();
  const pairs: TransferPair[] = [];
  for (const option of options) {
    if (used.has(option.out.id) || used.has(option.in.id)) continue;
    used.add(option.out.id);
    used.add(option.in.id);
    pairs.push({ outId: option.out.id, inId: option.in.id });
  }
  return pairs.sort((left, right) => left.outId - right.outId);
}

/**
 * The PostgREST `.or()` filter (without the outer "or(…)") that narrows the database read to
 * transactions looksLikeTransfer could accept: a transfer category, a transfer Plaid category, or
 * a keyword in the description or merchant. A superset: matchTransfers checks again.
 */
export function transferCandidateFilter(transferCategoryIds: readonly number[]) {
  if (transferCategoryIds.some((id) => !Number.isInteger(id))) throw new Error("Bad category id");
  const parts = [
    ...(transferCategoryIds.length ? [`category_id.in.(${transferCategoryIds.join(",")})`] : []),
    `plaid_category_primary.in.(${TRANSFER_PLAID_PRIMARIES.join(",")})`,
    ...TRANSFER_KEYWORDS.flatMap((word) => [`name.ilike."%${word}%"`, `merchant_name.ilike."%${word}%"`]),
  ];
  return parts.join(",");
}
