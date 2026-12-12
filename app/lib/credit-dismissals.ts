import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, isoDate, parseDate } from "./core/dates.ts";
import { FEE_LOOKBACK_DAYS } from "./core/card-plaid.ts";

/**
 * Dismissed and accepted credit suggestions and dismissed "credit hasn't posted" checks, shared
 * by the household (table `credit_dismissals`). Keys are `suggestionKey` ("txn:credit") and
 * `confirmationKey` ("credit:holding:period") from app/lib/core/card-plaid.ts.
 */
export type DismissalContext = { db: SupabaseClient; householdId: string };

/**
 * Only recent keys matter: suggestions come from transactions of the last FEE_LOOKBACK_DAYS
 * days (a dismissal is never older than its transaction), and checks from the current or
 * previous period.
 */
export const DISMISSAL_LOOKBACK_DAYS = FEE_LOOKBACK_DAYS + 30;

type Result<T> = { data: T; error: { message: string; code?: string } | null };

function check<T>(result: Result<T>, what: string): T {
  if (result.error) {
    const error = new Error(`Couldn't ${what}: ${result.error.message}`) as Error & { code?: string };
    error.code = result.error.code;
    throw error;
  }
  return result.data;
}

export async function loadCreditDismissals(context: DismissalContext, today: string): Promise<string[]> {
  const since = `${isoDate(addDays(parseDate(today)!, -DISMISSAL_LOOKBACK_DAYS))}T00:00:00Z`;
  const keys: string[] = [];
  for (let from = 0; ; from += 1000) {
    const result = await context.db.from("credit_dismissals").select("key").eq("household_id", context.householdId)
      .gte("created_at", since).order("key").range(from, from + 999);
    const rows = (check(result, "load dismissed credit suggestions") ?? []) as { key: string }[];
    keys.push(...rows.map((row) => String(row.key)));
    if (rows.length < 1000) return keys;
  }
}

/** Saves keys as handled; keys already saved (by anyone in the household) are left as they are. */
export async function addCreditDismissals(context: DismissalContext, keys: string[], email: string) {
  if (!keys.length) return;
  const rows = keys.map((key) => ({ household_id: context.householdId, key, created_by: email || null }));
  for (let from = 0; from < rows.length; from += 500) {
    check(await context.db.from("credit_dismissals").upsert(rows.slice(from, from + 500), { onConflict: "household_id,key", ignoreDuplicates: true }), "save the dismissal");
  }
}

export async function removeCreditDismissal(context: DismissalContext, key: string) {
  check(await context.db.from("credit_dismissals").delete().eq("household_id", context.householdId).eq("key", key), "undo the dismissal");
}
