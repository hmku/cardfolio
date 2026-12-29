import { churningRpc, refreshChurning } from "@/db/churning";
import { RedditClient, redditConfigured } from "@/db/reddit";
import { adminClient, errorResponse, isCronRequest } from "@/db/storage";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Stop asking Reddit after this long, leaving room to save and answer within maxDuration. */
const BUDGET_MS = 230_000;

/** Hourly r/churning refresh (see vercel.json). A run that doesn't finish is continued by the next. */
export async function GET(request: Request) {
  if (!isCronRequest(request)) return Response.json({ error: "Not authorized" }, { status: 401 });
  if (!redditConfigured()) return Response.json({ skipped: "Reddit's API key isn't set up" });
  try {
    const rpc = churningRpc(adminClient());
    if (!(await rpc<boolean>("lease", { p_seconds: 320 }))) return Response.json({ skipped: "Another refresh is running" });
    try {
      const result = await refreshChurning(rpc, new RedditClient({ deadline: Date.now() + BUDGET_MS }));
      console.log("churning refresh", JSON.stringify(result));
      return Response.json(result, { status: result.error ? 502 : 200 });
    } finally {
      await rpc("lease", { p_seconds: 0 });
    }
  } catch (error) {
    return await errorResponse(error, "Couldn't refresh r/churning");
  }
}
