import type { CardPlaidView, CreditConfirmation } from "../core/card-plaid.ts";
import { creditAmount } from "../core/credits.ts";
import { bonusLabel, holdingName, shortName, type Account, type Portfolio } from "../core/model.ts";
import type { DueItem } from "../core/stats.ts";
import { bonusProgressText, feePostingText } from "./card-plaid.ts";
import { inDays, money, recentDate, shortDate } from "./format.ts";

/** How a to-do item reads: a label, the text, and when it's due. `plaid` adds bank details when linked. */
export function dueText(portfolio: Portfolio, item: DueItem, today: Date, plaid?: CardPlaidView | null) {
  const who = (account: Account) => {
    const holding = portfolio.current(account.id);
    return holding ? holdingName(portfolio, holding) : portfolio.person(account.personId)?.name || "";
  };
  const linked = item.kind === "credit" ? undefined : plaid?.byAccount.get(item.account.id);
  switch (item.kind) {
    case "credit":
      return { label: "Credit", text: `${item.credit.name} ${money(creditAmount(item.credit, item.period.start))} on ${shortName(portfolio.product(item.credit.productId))}: ${item.holdings.length} card${item.holdings.length === 1 ? "" : "s"} left`, when: `${item.period.label} ends ${inDays(item.daysLeft)}` };
    case "review":
      return { label: "Review", text: `${item.rule.name}: ${who(item.account)}`, when: linked?.fee ? feePostingText(linked.fee, today) : "" };
    case "bonus": {
      if (item.daysLeft < 0) return { label: "Bonus", text: `Mark the ${bonusLabel(item.account.bonus!)} bonus earned, or note what happened: ${who(item.account)}`, when: `deadline was ${shortDate(item.deadline)}` };
      const progress = linked?.bonus;
      if (progress) return { label: "Bonus", text: `${bonusLabel(item.account.bonus!)}: ${who(item.account)} · ${bonusProgressText(progress)}`, when: `by ${shortDate(item.deadline)}` };
      return { label: "Bonus", text: `Spend ${item.account.bonus?.spendCents ? money(item.account.bonus.spendCents) : "the minimum"} for ${bonusLabel(item.account.bonus!)}: ${who(item.account)}`, when: `by ${shortDate(item.deadline)} (${inDays(item.daysLeft)})` };
    }
    case "payment": {
      const { payment } = item;
      if (payment.overdue) return { label: "Overdue", text: `${who(item.account)} payment is overdue${payment.minimumCents ? `: pay at least ${money(payment.minimumCents)}` : ""}`, when: payment.dueDate ? `was due ${shortDate(payment.dueDate)}` : "" };
      return { label: "Pay", text: `${money(payment.remainingCents)} statement balance on ${who(item.account)}`, when: `due ${shortDate(payment.dueDate)} (${inDays(payment.daysLeft ?? 0)})` };
    }
    case "pending":
      return { label: "Pending", text: `${who(item.account)} application`, when: `applied ${item.daysWaiting}d ago` };
  }
}

/** "Dell credit", but "Dining credit" rather than "Dining credit credit". */
const creditNoun = (name: string) => (/\bcredits?$/i.test(name.trim()) ? name : `${name} credit`);

/**
 * How a To do check reads: a credit marked used by hand whose statement credit never showed
 * up on the linked card. `name` is the credit and card ("Dell credit on biz plat HK7").
 */
export function checkText(portfolio: Portfolio, confirmation: CreditConfirmation, today: Date = new Date()) {
  const { credit, holding, markedOn, period } = confirmation;
  const name = `${creditNoun(credit.name)} on ${holdingName(portfolio, holding)}`;
  return {
    label: "Check", name, text: `${name} hasn't posted`,
    when: markedOn ? `marked used ${recentDate(markedOn, today)}` : `${period.label} ${period.end < today ? "ended" : "ends"} ${shortDate(period.end)}`,
  };
}
