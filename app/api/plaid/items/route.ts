import { addDays, isoDate, parseDate } from "@/app/lib/core/dates";
import { monthsBefore, planLoginConnect, syncProductsOf } from "@/app/lib/core/finance";
import { hideInvestmentCounts, planAccountTakeover } from "@/app/lib/core/plaid";
import { assertItemVisible, autoLinkItem, encryptToken, exchangePublicToken, getAccounts, hiddenItemIds, loadItem, noteItemError, PlaidApiError, removeItem, syncItemAccounts, type PlaidAccount } from "@/db/plaid";
import { syncDate, syncItem, type ItemSyncResult } from "@/db/plaid-sync";
import { errorMessage, errorResponse, positiveId, readJson, requireHousehold, type HouseholdContext } from "@/db/storage";

export const runtime = "nodejs";
// Connecting runs a first sync (up to two years of transactions, holdings); Plaid may still be
// gathering history, which later syncs pick up.
export const maxDuration = 300;

/**
 * The first sync after connecting or reconnecting: balances, whatever transactions are ready,
 * card statement details and holdings. Investment transactions can take Plaid a minute or two
 * the first time, so they wait for the webhook or the daily sync. A failure here doesn't undo
 * the connection.
 */
async function firstSync(context: HouseholdContext, itemId: number): Promise<ItemSyncResult | { ok: false; error: string }> {
  try {
    const result = await syncItem(context, itemId, { products: ["transactions", "liabilities", "holdings"] });
    return context.hideInvestments ? hideInvestmentCounts(result) : result;
  } catch (error) {
    return { ok: false, error: errorMessage(error, "Couldn't sync yet") };
  }
}

type Body = { publicToken?: string; institution?: { id?: string; name?: string } | null; itemId?: number; personId?: number | null };

/** The cardholder id if it belongs to this household, else null. */
async function householdPerson(context: HouseholdContext, personId: unknown) {
  if (!personId) return null;
  const { data, error } = await context.db.from("people").select("id").eq("household_id", context.householdId).eq("id", positiveId(personId) ?? 0).maybeSingle();
  if (error) throw error;
  if (!data) throw new Response("That cardholder wasn't found", { status: 404 });
  return data.id as number;
}

/**
 * Whether the household already has this login (same institution and accounts), e.g. connected
 * by the other person, and if so whether the new connection brings products it lacks (see
 * planLoginConnect).
 */
async function connectPlan(context: HouseholdContext, institutionId: string | null, accounts: PlaidAccount[], products: string[] | null | undefined) {
  if (!institutionId) return { kind: "new" } as const;
  // Disconnected logins don't count: connecting one again is a new login (see adoptDisconnectedAccounts).
  const { data: items, error } = await context.db.from("plaid_items").select("id, institution_id, synced_products").eq("household_id", context.householdId).eq("institution_id", institutionId).is("removed_at", null);
  if (error) throw error;
  if (!items?.length) return { kind: "new" } as const;
  const { data: rows, error: accountsError } = await context.db.from("plaid_accounts").select("id, item_id, plaid_account_id, mask, subtype, type").in("item_id", items.map((item) => item.id));
  if (accountsError) throw accountsError;
  return planLoginConnect(
    institutionId,
    accounts.map((account) => ({ plaidAccountId: account.account_id, mask: account.mask, subtype: account.subtype, type: account.type })),
    products,
    items.map((item) => ({
      id: item.id as number,
      institutionId: item.institution_id as string | null,
      syncedProducts: item.synced_products as string[] | null,
      accounts: (rows || []).filter((row) => row.item_id === item.id).map((row) => ({
        rowId: row.id as number, plaidAccountId: row.plaid_account_id as string, mask: row.mask as string | null, subtype: row.subtype as string | null, type: row.type as string | null,
      })),
    })),
  );
}

/**
 * Hands the accounts the new connection carries over from the stored one (keeping their
 * links, owners, rules and history) and makes the stored one skip them from now on.
 */
async function shareLogin(context: HouseholdContext, newItemId: number, plan: { itemId: number; move: { rowId: number; plaidAccountId: string }[]; release: string[] }, products: string[]) {
  const { db } = context;
  for (const { rowId, plaidAccountId } of plan.move) {
    const { error } = await db.from("plaid_accounts").update({ item_id: newItemId, plaid_account_id: plaidAccountId }).eq("household_id", context.householdId).eq("id", rowId);
    if (error) throw error;
  }
  // The new connection pulls these accounts' transactions again under its own ids.
  if (plan.move.length && syncProductsOf(products).includes("transactions")) {
    const { error } = await db.from("transactions").delete().eq("household_id", context.householdId).in("plaid_account_id", plan.move.map((row) => row.rowId));
    if (error) throw error;
  }
  if (plan.release.length) {
    const { data, error } = await db.from("plaid_items").select("ignored_accounts").eq("id", plan.itemId).single();
    if (error) throw error;
    const ignored = [...new Set([...((data.ignored_accounts as string[] | null) || []), ...plan.release])];
    const { error: updateError } = await db.from("plaid_items").update({ ignored_accounts: ignored, updated_at: new Date().toISOString() }).eq("id", plan.itemId);
    if (updateError) throw updateError;
  }
}

/**
 * Stores a login Plaid just created (the item row, and which accounts it shares with a stored
 * connection of the same login). Throws a 409 for a login the household already has.
 */
async function storeLogin(context: HouseholdContext, body: Body, personId: number | null, accessToken: string, plaidItemId: string) {
  const { accounts, item } = await getAccounts(accessToken);
  const institutionId = item.institution_id || body.institution?.id || null;
  const plan = await connectPlan(context, institutionId, accounts, item.products);
  if (plan.kind === "duplicate") {
    // Don't keep (and pay for) a second copy: every transaction would be counted twice.
    // Don't point a member at a login that's hidden from them (or confirm it exists).
    const hidden = (await hiddenItemIds(context)).has(plan.itemId);
    throw new Response(hidden ? "This login is already connected in Cardfolio." : "This bank login is already connected; use Reconnect on it instead.", { status: 409 });
  }
  const { data, error } = await context.db.from("plaid_items").insert({
    household_id: context.householdId,
    plaid_item_id: plaidItemId,
    access_token_encrypted: encryptToken(accessToken),
    institution_id: institutionId,
    institution_name: body.institution?.name?.slice(0, 100) || null,
    added_by: context.user.id,
    added_by_email: context.user.email,
    consent_expires_at: item.consent_expiration_time || null,
    person_id: personId,
    ignored_accounts: plan.kind === "share" ? plan.ignore : [],
  }).select("id").single();
  if (error) throw error;
  return { id: data.id as number, institutionId, accounts, plan, products: item.products || [] };
}

/** Days of transactions a new login pulls (Link's days_requested in createLinkToken). */
const TRANSACTION_DAYS = 730;

/**
 * A login that was disconnected and is now connected again: the new login continues the kept
 * accounts it matches (see planAccountTakeover), so their card links, owners, rules and older
 * history carry on and nothing is counted twice. Their transactions (and investment
 * transactions) from the window the new login pulls again are deleted first; it brings them
 * back under its own ids. Returns how many accounts were taken over.
 */
async function adoptDisconnectedAccounts(context: HouseholdContext, stored: { id: number; institutionId: string | null; accounts: PlaidAccount[]; plan: { kind: string; ignore?: string[]; move?: { plaidAccountId: string }[] }; products: string[] }) {
  if (!stored.institutionId) return 0;
  const { db, householdId } = context;
  const { data: removed, error } = await db.from("plaid_items").select("id").eq("household_id", householdId).eq("institution_id", stored.institutionId)
    .not("removed_at", "is", null).order("removed_at", { ascending: false });
  if (error) throw error;
  if (!removed?.length) return 0;
  const order = removed.map((item) => item.id as number);
  const { data: rows, error: rowsError } = await db.from("plaid_accounts").select("id, item_id, mask, subtype, type").eq("household_id", householdId).in("item_id", order).not("disconnected_at", "is", null);
  if (rowsError) throw rowsError;
  const kept = (rows || [])
    .sort((left, right) => order.indexOf(left.item_id as number) - order.indexOf(right.item_id as number) || (left.id as number) - (right.id as number))
    .map((row) => ({ rowId: row.id as number, mask: row.mask as string | null, subtype: row.subtype as string | null, type: row.type as string | null }));
  // Accounts the new login skips, or carries over from a connected login, aren't taken over.
  const skip = new Set([...(stored.plan.ignore || []), ...(stored.plan.move || []).map((row) => row.plaidAccountId)]);
  const takeover = planAccountTakeover(
    stored.accounts.filter((account) => !skip.has(account.account_id)).map((account) => ({ plaidAccountId: account.account_id, mask: account.mask, subtype: account.subtype, type: account.type })),
    kept,
  );
  if (!takeover.length) return 0;
  const ids = takeover.map((row) => row.rowId);
  const today = syncDate();
  const products = syncProductsOf(stored.products);
  if (products.includes("transactions")) {
    const { error: deleteError } = await db.from("transactions").delete().eq("household_id", householdId).in("plaid_account_id", ids)
      .gte("date", isoDate(addDays(parseDate(today)!, -TRANSACTION_DAYS)));
    if (deleteError) throw deleteError;
  }
  if (products.includes("investment_transactions")) {
    const { error: deleteError } = await db.from("investment_transactions").delete().eq("household_id", householdId).in("plaid_account_id", ids)
      .gte("date", monthsBefore(today, 24));
    if (deleteError) throw deleteError;
  }
  for (const { rowId, plaidAccountId } of takeover) {
    const { error: updateError } = await db.from("plaid_accounts").update({ item_id: stored.id, plaid_account_id: plaidAccountId, disconnected_at: null })
      .eq("household_id", householdId).eq("id", rowId);
    if (updateError) throw updateError;
  }
  return takeover.length;
}

/** Finishes connecting a bank: swaps Link's public token, stores the item and its cards. */
export async function POST(request: Request) {
  try {
    const context = await requireHousehold(request);
    const body = await readJson<Body>(request);
    if (!body.publicToken) throw new Response("Missing the token from Plaid", { status: 400 });
    const personId = await householdPerson(context, body.personId);
    const { accessToken, itemId } = await exchangePublicToken(body.publicToken);
    // From here the login exists (and is billed) at Plaid, so remove it again if it isn't stored.
    const stored = await storeLogin(context, body, personId, accessToken, itemId).catch(async (error: unknown) => {
      await removeItem(accessToken).catch(() => undefined);
      throw error;
    });
    if (stored.plan.kind === "share") await shareLogin(context, stored.id, stored.plan, stored.products);
    await adoptDisconnectedAccounts(context, stored);
    const linked = await syncItemAccounts(context, stored.id, stored.accounts);
    return Response.json({ ...linked, sync: await firstSync(context, stored.id) });
  } catch (error) {
    return await errorResponse(error, "Couldn't connect that bank");
  }
}

/**
 * With personId: changes whose login this is (its accounts that followed the old owner move
 * along) and redoes automatic card matching for the new owner (links made by hand stay).
 * Without: re-reads the item's cards, e.g. after reconnecting it in Link's update mode.
 */
export async function PATCH(request: Request) {
  try {
    const context = await requireHousehold(request);
    const body = await readJson<Body>(request);
    const { itemId } = body;
    if ("personId" in body) {
      const personId = await householdPerson(context, body.personId);
      const { data: current, error: currentError } = await context.db.from("plaid_items").select("id, person_id").eq("household_id", context.householdId).eq("id", positiveId(itemId) ?? 0).is("removed_at", null).maybeSingle();
      if (currentError) throw currentError;
      if (!current) throw new Response("That bank connection wasn't found", { status: 404 });
      await assertItemVisible(context, current.id as number);
      const { error } = await context.db.from("plaid_items").update({ person_id: personId, updated_at: new Date().toISOString() }).eq("id", current.id);
      if (error) throw error;
      const followers = context.db.from("plaid_accounts").update({ person_id: personId }).eq("item_id", current.id);
      const { error: accountsError } = current.person_id ? await followers.or(`person_id.is.null,person_id.eq.${current.person_id}`) : await followers.is("person_id", null);
      if (accountsError) throw accountsError;
      // Automatic links were made for the old owner's cards; match again for the new owner.
      const { error: unlinkError } = await context.db.from("plaid_accounts").update({ account_id: null, link_source: null }).eq("item_id", current.id).eq("link_source", "auto");
      if (unlinkError) throw unlinkError;
      return Response.json({ linked: await autoLinkItem(context, current.id) });
    }
    const item = await loadItem(context, itemId);
    try {
      const { accounts, item: details } = await getAccounts(item.accessToken);
      const { error } = await context.db.from("plaid_items").update({ status: "ok", error_code: null, consent_expires_at: details.consent_expiration_time || null, updated_at: new Date().toISOString() }).eq("id", item.id);
      if (error) throw error;
      const linked = await syncItemAccounts(context, item.id, accounts);
      return Response.json({ ...linked, sync: await firstSync(context, item.id) });
    } catch (error) {
      await noteItemError(context, item.id, error);
      throw error;
    }
  } catch (error) {
    return await errorResponse(error, "Couldn't refresh that bank");
  }
}

/**
 * Disconnects a bank: removes the item at Plaid (which stops billing), then marks it removed
 * here (cardfolio_disconnect_plaid_item), keeping its accounts with their transactions and
 * balance history. It's never synced again and no longer shows in Settings.
 */
export async function DELETE(request: Request) {
  try {
    const context = await requireHousehold(request);
    const { itemId } = await readJson<Body>(request);
    const item = await loadItem(context, itemId);
    await removeItem(item.accessToken).catch((error) => {
      // Already gone at Plaid is fine; anything else should stop us marking our copy removed.
      if (!(error instanceof PlaidApiError && ["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes(error.code))) throw error;
    });
    const { error } = await context.db.rpc("cardfolio_disconnect_plaid_item", { p_household: context.householdId, p_item: item.id, p_today: syncDate() });
    if (error) throw error;
    return Response.json({ ok: true });
  } catch (error) {
    return await errorResponse(error, "Couldn't disconnect that bank");
  }
}
