"use client";

import { useState } from "react";
import { holdingName, type Portfolio, type Product } from "../lib/core/model";
import type { CardPlaidView, CreditConfirmation } from "../lib/core/card-plaid";
import type { DueItem } from "../lib/core/stats";
import { dueText } from "../lib/presentation/due";
import { shortDate } from "../lib/presentation/format";

const TODO_PREVIEW = 5;

type Row = { kind: "due"; item: DueItem } | { kind: "check"; confirmation: CreditConfirmation };

export function DueList({ portfolio, items, onOpenAccount, onOpenCredits, plaid, checks = [], onDismissCheck }: {
  portfolio: Portfolio;
  items: DueItem[];
  onOpenAccount: (id: number) => void;
  onOpenCredits: (product: Product) => void;
  /** Bank details for linked cards (bonus spend, fee postings). */
  plaid?: CardPlaidView | null;
  /** Credits marked used by hand whose statement credit hasn't shown up on the linked card. */
  checks?: CreditConfirmation[];
  onDismissCheck?: (confirmation: CreditConfirmation) => void;
}) {
  const [showAllTodos, setShowAllTodos] = useState(false);
  const rows: Row[] = [...items.map((item) => ({ kind: "due" as const, item })), ...checks.map((confirmation) => ({ kind: "check" as const, confirmation }))];
  if (!rows.length) return null;
  return (
    <section className="todo" aria-label="To do">
      <div className="todo-head"><h2>To do</h2><span className="meta num">{rows.length}</span></div>
      <div className="due-list">
        {(showAllTodos ? rows : rows.slice(0, TODO_PREVIEW)).map((row, index) => {
          if (row.kind === "check") {
            const { confirmation } = row;
            const { credit, holding } = confirmation;
            const name = `${credit.name} credit on ${holdingName(portfolio, holding)}`;
            return (
              <div key={confirmation.key} className="due-item with-action">
                <button type="button" className="due-open" onClick={() => onOpenAccount(holding.accountId)}
                  title={`Marked used, but no matching statement credit has shown up on this card's bank feed. Check the card's statement, or dismiss this if it posted another way.`}>
                  <span className="due-kind">Check</span><span>{name} hasn&apos;t posted</span>
                  <span className="when">{confirmation.markedOn ? `marked used ${shortDate(confirmation.markedOn)}` : `${confirmation.period.label} ends ${shortDate(confirmation.period.end)}`}</span>
                </button>
                {onDismissCheck && <button type="button" className="btn small" onClick={() => onDismissCheck(confirmation)} aria-label={`Dismiss ${name} check`}>Dismiss</button>}
              </div>
            );
          }
          const { item } = row;
          const text = dueText(portfolio, item, plaid);
          const accountId = item.kind === "credit" ? null : item.account.id;
          const product = item.kind === "credit" ? portfolio.product(item.credit.productId) : undefined;
          return (
            <button key={index} type="button" className="due-item" onClick={() => {
              if (accountId !== null) onOpenAccount(accountId);
              else if (product) onOpenCredits(product);
            }}>
              <span className={`due-kind ${item.kind === "payment" && item.payment.overdue ? "alert" : ""}`}>{text.label}</span><span>{text.text}</span><span className="when">{text.when}</span>
            </button>
          );
        })}
      </div>
      {rows.length > TODO_PREVIEW && (
        <button type="button" className="btn small todo-more" onClick={() => setShowAllTodos(!showAllTodos)}>
          {showAllTodos ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}
