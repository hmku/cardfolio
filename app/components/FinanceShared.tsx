"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Portfolio } from "../lib/core/model";
import type { FinanceContext } from "../lib/finance-data";
import type { TransactionFilters } from "../lib/presentation/transaction-view";
import { errorText } from "../lib/api";

/** What Portfolio passes to every finance page (Transactions, Cash flow, Investments, Accounts). */
export type FinancePageProps = {
  context: FinanceContext;
  /** Cards, people and products, e.g. to name a linked card or a person. */
  portfolio: Portfolio;
  notify: (text: string, error?: boolean) => void;
  /** Opens Settings (bank connections live there). */
  onOpenSettings: () => void;
  /** The Transactions tab's filters, kept by Portfolio so they survive tab switches. */
  transactionFilters: TransactionFilters;
  onTransactionFilters: (filters: TransactionFilters) => void;
  /** Opens the Transactions tab with these filters (the rest reset), e.g. from Cash flow. */
  onShowTransactions: (filters: Partial<TransactionFilters>) => void;
};

/**
 * Loads data for a page: `data` is null until the first load finishes; `reload()` loads again.
 * The loader must be stable (useCallback) or it reloads on every render. Only the latest load
 * counts, so a slow reload started before the loader changed (say, a different chart range)
 * can't overwrite the newer data.
 */
export function useFinanceLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const latest = useRef(0);
  // Each load takes a number; its result is used only while no later load has started.
  const start = useCallback(() => {
    const id = ++latest.current;
    const current = () => id === latest.current;
    return load().then(
      (value) => { if (current()) { setData(value); setError(""); } },
      (reason) => { if (current()) setError(errorText(reason, "Couldn't load this page.")); },
    );
  }, [load]);
  useEffect(() => {
    start();
    // A load still running when the loader changes or the page closes is dropped.
    return () => { latest.current += 1; };
  }, [start]);
  return { data, error, reload: start };
}

/** Page frame: a heading row (title + optional actions), a load error, then the content. */
export function FinanceSection({ title, actions, error, onRetry, children }: { title: string; actions?: ReactNode; error?: string; onRetry?: () => void; children: ReactNode }) {
  return (
    <section className="finance-page">
      <div className="finance-head">
        <h2>{title}</h2>
        {actions}
      </div>
      {error && <div className="error-banner" role="alert"><span>{error}</span>{onRetry && <button type="button" className="btn small" onClick={onRetry}>Retry</button>}</div>}
      {children}
    </section>
  );
}

/** The loading hint for a page's first load; nothing once that load failed (the error banner says why). */
export function FinanceLoading({ error }: { error?: string }) {
  return error ? null : <p className="hint" role="status">Loading…</p>;
}

/** Shown when there's nothing to list yet. */
export function FinanceEmpty({ children, onOpenSettings }: { children: ReactNode; onOpenSettings?: () => void }) {
  return (
    <div className="finance-empty">
      <p>{children}</p>
      {onOpenSettings && <button type="button" className="btn small" onClick={onOpenSettings}>Open Settings → Bank connections</button>}
    </div>
  );
}
