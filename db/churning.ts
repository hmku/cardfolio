import type { SupabaseClient } from "@supabase/supabase-js";
import { flattenComments, nextRead, toItem, type ChurningItem, type RedditListing, type RedditThing } from "../app/lib/core/churning.ts";
import { OutOfTime, RedditError, type RedditClient } from "./reddit.ts";

const HOUR = 3_600_000;
const YEAR = 365 * 24 * HOUR;
const LISTING_PAGES = 10; // Reddit lists only the newest ~1,000 posts
const MAX_FAILURES = 5;

/** Runs one of the public.churning_* functions (migration 20261227000003). */
export type Rpc = <T = unknown>(name: string, args?: Record<string, unknown>) => Promise<T>;

export function churningRpc(db: SupabaseClient): Rpc {
  return async <T>(name: string, args: Record<string, unknown> = {}) => {
    const { data, error } = await db.rpc(`churning_${name}`, args);
    if (error) throw new Error(`churning_${name}: ${error.message}`);
    return data as T;
  };
}

/**
 * Copies new r/churning activity into the archive until done or the client's deadline. Everything
 * is saved as it arrives, so a run that stops early is simply continued by the next one.
 */
export async function refreshChurning(rpc: Rpc, reddit: Pick<RedditClient, "get" | "requests">, now = Date.now) {
  const result = { threads: 0, failed: 0, rechecked: 0, removed: 0, finished: false, error: null as string | null };
  try {
    const { meta } = await rpc<{ meta: Record<string, string> }>("status");
    // Every page once a day (and until that has worked once); otherwise just the newest posts.
    const full = !(Date.parse(meta.listed ?? "") > now() - 24 * HOUR);
    await readListing(rpc, reddit, full ? LISTING_PAGES : 1, now() - YEAR);
    if (full) {
      result.removed = await rpc<number>("prune");
      await rpc("note", { p_values: { listed: new Date(now()).toISOString() } });
    }
    // Newest first, so a run that stops early still has the latest discussion.
    for (const thread of await rpc<{ id: string; created: string }[]>("due")) {
      try {
        await readThread(rpc, reddit, thread.id);
        await rpc("thread_done", { p_thread: thread.id, p_next: nextRead(thread.created, now()) });
        result.threads += 1;
      } catch (error) {
        if (!(error instanceof RedditError)) throw error;
        result.failed += 1;
        await rpc("thread_done", { p_thread: thread.id, p_next: new Date(now() + 6 * HOUR).toISOString(), p_error: error.message });
        if (result.failed >= MAX_FAILURES) throw new RedditError(`Stopped after repeated failures. Last: ${error.message}`);
      }
    }
    await rpc("note", { p_values: { updated: new Date(now()).toISOString() } });
    result.rechecked = await recheck(rpc, reddit);
    result.finished = true;
  } catch (error) {
    if (!(error instanceof OutOfTime)) result.error = error instanceof Error ? error.message : "Refresh failed";
  }
  await rpc("note", { p_values: { ran: new Date(now()).toISOString(), error: result.error ?? "" } });
  return { ...result, requests: reddit.requests };
}

async function readListing(rpc: Rpc, reddit: Pick<RedditClient, "get">, pages: number, cutoff: number) {
  let after: string | null | undefined;
  for (let page = 0; page < pages; page += 1) {
    const { data } = await reddit.get("/r/churning/new", { limit: 100, ...(after && { after }) });
    const posts = data.children.map(toItem);
    const recent = posts.filter((post) => Date.parse(post.created) >= cutoff);
    if (recent.length) await rpc("save", { p_items: recent });
    after = data.after;
    if (!after || recent.length < posts.length || !posts.length) return;
  }
}

async function readThread(rpc: Rpc, reddit: Pick<RedditClient, "get">, thread: string) {
  const path = `/comments/${thread.slice(3)}`;
  const save = (things: RedditThing[], done: string[] = []) => {
    const { items, more } = flattenComments(things);
    // Anything Reddit didn't return this time is gone, so `done` ids aren't asked for again.
    return rpc("save", { p_items: items satisfies ChurningItem[], p_thread: thread, p_more: more.filter((child) => !done.includes(child)), p_done: done });
  };
  const comments = async (params: Record<string, string | number>) => (await reddit.get<RedditListing[]>(path, { limit: 500, ...params }))[1].data.children;

  await save(await comments({ sort: "new" }));
  const asked = new Set<string>();
  for (;;) {
    const waiting = (await rpc<string[]>("pending", { p_thread: thread })).filter((child) => !asked.has(child));
    if (!waiting.length) return;
    const chain = waiting.find((child) => child.startsWith("t1_"));
    const batch = chain ? [chain] : waiting.slice(0, 100);
    let things: RedditThing[];
    if (chain) things = await comments({ comment: chain.slice(3) });
    else {
      const { json } = await reddit.get<{ json: { errors?: unknown[]; data?: { things: RedditThing[] } } }>("/api/morechildren", { api_type: "json", link_id: thread, children: batch.join(",") });
      if (json.errors?.length || !json.data) throw new RedditError("Reddit could not expand a thread");
      things = json.data.things;
    }
    batch.forEach((child) => asked.add(child));
    await save(things, batch);
  }
}

/** Asks Reddit about everything not seen for most of a day, to pick up edits, deletions, scores and comment counts. */
async function recheck(rpc: Rpc, reddit: Pick<RedditClient, "get">) {
  const ids = await rpc<string[]>("stale", { p_limit: 20_000 });
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    const { data } = await reddit.get("/api/info", { id: batch.join(",") });
    await rpc("save", { p_items: data.children.map(toItem), p_checked: batch });
  }
  return ids.length;
}
