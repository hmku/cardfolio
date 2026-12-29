import { churningQuery, type ChurningComment, type ChurningHit, type ChurningStatus } from "@/app/lib/core/churning";
import { churningRpc } from "@/db/churning";
import { redditConfigured } from "@/db/reddit";
import { errorResponse, requireHousehold } from "@/db/storage";

export const runtime = "nodejs";

const PAGE_SIZE = 20;

/** For signed-in members: `?q=` searches, `?thread=t1_…` returns a conversation, neither gives the archive's status. */
export async function GET(request: Request) {
  try {
    const { db } = await requireHousehold(request);
    const rpc = churningRpc(db);
    const params = new URL(request.url).searchParams;
    const thread = params.get("thread");
    if (thread !== null) {
      if (!/^t[13]_[a-z0-9]{1,12}$/.test(thread)) throw new Response("That conversation id isn't valid", { status: 400 });
      return Response.json({ comments: await rpc<ChurningComment[]>("thread", { p_target: thread }) });
    }
    const query = churningQuery(params);
    if (query.p_query) return Response.json({ hits: await rpc<ChurningHit[]>("search", { ...query, p_limit: PAGE_SIZE }) });
    return Response.json({ ...(await rpc<Omit<ChurningStatus, "configured">>("status")), configured: redditConfigured() });
  } catch (error) {
    return await errorResponse(error, "Couldn't search r/churning");
  }
}
