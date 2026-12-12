import type { SupabaseClient } from "@supabase/supabase-js";
import { matchTransfers, transferCandidateFilter, type TransferCandidate } from "../app/lib/core/transfers.ts";

/**
 * Links transfers between the household's own accounts after a transactions sync (see
 * app/lib/core/transfers.ts): reads the unlinked transactions that look like payments or
 * transfers, pairs them with the pure matcher and links each pair in one database call
 * (cardfolio_link_transfers, which re-checks that both rows are still unlinked). Resolves to how
 * many pairs were linked.
 */
export async function linkTransfers(context: { db: SupabaseClient; householdId: string }) {
  const { db, householdId } = context;
  const categoryResult = await db.from("categories").select("id, kind").eq("household_id", householdId);
  if (categoryResult.error) throw new Error(`Couldn't load categories: ${categoryResult.error.message}`);
  const kinds = new Map((categoryResult.data || []).map((row) => [Number(row.id), row.kind as TransferCandidate["categoryKind"]]));
  const transferIds = [...kinds].filter(([, kind]) => kind === "transfer").map(([id]) => id);

  const candidates: TransferCandidate[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("transactions")
      .select("id, plaid_account_id, date, amount_cents, name, merchant_name, pending, plaid_category_primary, category_id")
      .eq("household_id", householdId).is("transfer_transaction_id", null).eq("transfer_dismissed", false).eq("pending", false)
      .or(transferCandidateFilter(transferIds))
      .order("id").range(from, from + 999);
    if (error) throw new Error(`Couldn't load transfers: ${error.message}`);
    for (const row of data || []) {
      candidates.push({
        id: Number(row.id),
        plaidAccountId: Number(row.plaid_account_id),
        date: String(row.date),
        amountCents: Number(row.amount_cents),
        name: String(row.name),
        merchantName: (row.merchant_name as string | null) ?? null,
        pending: Boolean(row.pending),
        plaidPrimary: (row.plaid_category_primary as string | null) ?? null,
        categoryKind: row.category_id === null ? null : kinds.get(Number(row.category_id)) ?? null,
        transferId: null,
        transferDismissed: false,
      });
    }
    if (!data || data.length < 1000) break;
  }

  const pairs = matchTransfers(candidates);
  let linked = 0;
  for (let index = 0; index < pairs.length; index += 500) {
    const chunk = pairs.slice(index, index + 500).map((pair) => [pair.outId, pair.inId]);
    const { data, error } = await db.rpc("cardfolio_link_transfers", { p_household: householdId, p_pairs: chunk });
    if (error) throw new Error(`Couldn't link transfers: ${error.message}`);
    linked += Number(data) || 0;
  }
  return linked;
}
