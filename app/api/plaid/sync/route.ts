import { hideInvestmentCounts } from "@/app/lib/core/plaid";
import { assertItemVisible, hiddenItemIds } from "@/db/plaid";
import { syncHousehold, syncItem } from "@/db/plaid-sync";
import { errorResponse, positiveId, requireHousehold } from "@/db/storage";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * "Sync now": syncs one bank login (body { itemId }) or every login in the household. Logins
 * hidden from a member with hideInvestments still sync, but are left out of the results, and
 * that member's results leave out holdings and investment transactions.
 */
export async function POST(request: Request) {
  try {
    const context = await requireHousehold(request);
    const { itemId } = (await request.json().catch(() => null) || {}) as { itemId?: unknown };
    const shown = <T extends object>(result: T) => (context.hideInvestments ? hideInvestmentCounts(result) : result);
    if (itemId !== undefined && itemId !== null) {
      const id = positiveId(itemId);
      if (id === null) throw new Response("That bank connection wasn't found", { status: 404 });
      await assertItemVisible(context, id);
      return Response.json({ items: [shown(await syncItem(context, id))] });
    }
    const hidden = await hiddenItemIds(context);
    const { items, snapshots } = await syncHousehold(context);
    return Response.json({ items: items.filter((item) => !hidden.has(item.itemId)).map(shown), snapshots });
  } catch (error) {
    return await errorResponse(error, "Couldn't sync");
  }
}
