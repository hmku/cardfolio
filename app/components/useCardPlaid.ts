"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { summarizeCardPlaid, type CardPlaidData, type CardPlaidView } from "../lib/core/card-plaid";
import { isoDate } from "../lib/core/dates";
import type { Portfolio } from "../lib/core/model";
import { bonusStatus } from "../lib/core/stats";
import { addCreditDismissals, loadCreditDismissals, removeCreditDismissal } from "../lib/credit-dismissals";
import { loadCardPlaidData, type FinanceContext } from "../lib/finance-data";

/** Where dismissals were kept before they were shared (read once, moved to the table, then removed). */
const LEGACY_HANDLED_KEY = "cardfolio-credit-suggestions-v1";

function readLegacyHandled(): string[] {
  try {
    const value = JSON.parse(localStorage.getItem(LEGACY_HANDLED_KEY) || "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch { return []; }
}

function writeLegacyHandled(keys: string[]) {
  try { localStorage.setItem(LEGACY_HANDLED_KEY, JSON.stringify(keys.slice(-500))); } catch { /* storage unavailable */ }
}

/**
 * Plaid details for the Cards and Credits tabs: balances, payments due, bonus spend, fee
 * postings and suggested credit uses for linked cards. Null until loaded, and stays null if
 * Plaid isn't set up (missing tables, no access): the pages then look as they did before.
 * Dismissed and accepted suggestions, and dismissed "credit hasn't posted" checks, are shared
 * by the household (table `credit_dismissals`); keys this browser kept before are moved there
 * on the first load. Until that table exists, this browser's list is used as before.
 */
export function useCardPlaid(context: FinanceContext | null, portfolio: Portfolio | null, today: Date, email = "") {
  const [data, setData] = useState<CardPlaidData | null>(null);
  const [loaded, setLoaded] = useState<string[]>(() => (typeof window === "undefined" ? [] : readLegacyHandled()));
  /** Whether the shared table is in use (false: it's missing or unreadable, so this browser's list is used). */
  const [shared, setShared] = useState(false);
  // Changes made in this tab, kept on top of what loads so a reload that started before a write
  // finished can't bring a dismissed item back.
  const [added, setAdded] = useState<string[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [dismissalVersion, setDismissalVersion] = useState(0);
  const day = isoDate(today);
  // Which purchases to load: open cards in a bonus window with a spend target. A string key so
  // unrelated portfolio reloads don't refetch.
  const windowsKey = useMemo(() => {
    if (!portfolio) return "";
    return JSON.stringify(portfolio.accounts.flatMap((account) => {
      const bonus = bonusStatus(account, today);
      return bonus && account.bonus?.spendCents && account.approvedOn ? [{ accountId: account.id, from: account.approvedOn, to: isoDate(bonus.deadline) }] : [];
    }));
  }, [portfolio, today]);

  // The portfolio only gates the first load; windowsKey carries what matters from it.
  const ready = Boolean(portfolio);
  useEffect(() => {
    if (!context || !ready) return;
    let active = true;
    loadCardPlaidData(context, { today: day, bonusWindows: JSON.parse(windowsKey || "[]") })
      .then((value) => { if (active) setData(value); })
      .catch((reason) => { if (active) console.warn("Card bank details unavailable:", reason); });
    return () => { active = false; };
  }, [context, day, windowsKey, version, ready]);

  useEffect(() => {
    const onFocus = () => setVersion((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // The household's dismissals; moves this browser's old list into the table the first time.
  useEffect(() => {
    if (!context) return;
    let active = true;
    (async () => {
      const keys = await loadCreditDismissals(context, day);
      const legacy = readLegacyHandled();
      const missing = legacy.filter((key) => !keys.includes(key));
      if (missing.length) await addCreditDismissals(context, missing, email);
      if (legacy.length) {
        try { localStorage.removeItem(LEGACY_HANDLED_KEY); } catch { /* storage unavailable */ }
      }
      return [...keys, ...missing];
    })()
      .then((keys) => { if (active) { setLoaded(keys); setShared(true); } })
      .catch((reason) => { if (active) { setShared(false); console.warn("Shared credit dismissals unavailable; using this browser's list:", reason); } });
    return () => { active = false; };
  }, [context, day, email, version, dismissalVersion]);

  // Live updates: another member dismissed or brought back something.
  const householdId = context?.householdId;
  const db = context?.db;
  useEffect(() => {
    if (!db || !householdId || !shared) return;
    const channel = db.channel(`credit-dismissals-${householdId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "credit_dismissals", filter: `household_id=eq.${householdId}` }, () => setDismissalVersion((value) => value + 1))
      .subscribe();
    return () => { void db.removeChannel(channel); };
  }, [db, householdId, shared]);

  const remember = useCallback((key: string) => {
    setAdded((current) => [...current.filter((item) => item !== key), key]);
    setRemoved((current) => current.filter((item) => item !== key));
    if (!shared || !context) {
      writeLegacyHandled([...readLegacyHandled().filter((item) => item !== key), key]);
      return;
    }
    addCreditDismissals(context, [key], email)
      .then(() => {
        setLoaded((current) => (current.includes(key) ? current : [...current, key]));
      })
      .catch((reason) => {
        console.warn(reason);
        setAdded((current) => current.filter((item) => item !== key));
      });
  }, [context, email, shared]);
  const forget = useCallback((key: string) => {
    setRemoved((current) => [...current.filter((item) => item !== key), key]);
    setAdded((current) => current.filter((item) => item !== key));
    if (!shared || !context) {
      writeLegacyHandled(readLegacyHandled().filter((item) => item !== key));
      return;
    }
    removeCreditDismissal(context, key)
      .then(() => {
        setLoaded((current) => current.filter((item) => item !== key));
      })
      .catch((reason) => {
        console.warn(reason);
        setRemoved((current) => current.filter((item) => item !== key));
      });
  }, [context, shared]);

  /** Reloads the bank details now, e.g. after linking a card or syncing in Settings. */
  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  const handledSet = useMemo(() => {
    const keys = new Set([...loaded, ...added]);
    for (const key of removed) keys.delete(key);
    return keys;
  }, [loaded, added, removed]);
  const view = useMemo<CardPlaidView | null>(
    () => (data && portfolio && data.cards.length ? summarizeCardPlaid(portfolio, data, today, handledSet) : null),
    [data, portfolio, today, handledSet],
  );
  /** Keys the household dismissed or accepted: suggestions and credit checks. */
  return { view, handled: handledSet, remember, forget, refresh };
}
