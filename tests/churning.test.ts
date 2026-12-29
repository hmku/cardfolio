import assert from "node:assert/strict";
import test from "node:test";
import { churningCategory, churningQuery, flattenComments, nextRead, toItem, type RedditThing } from "../app/lib/core/churning.ts";
import { refreshChurning, type Rpc } from "../db/churning.ts";
import { OutOfTime, RedditClient, RedditError } from "../db/reddit.ts";

const NOW = Date.parse("2026-12-28T12:00:00Z");
const seconds = (daysAgo: number) => NOW / 1000 - daysAgo * 86400;
const post = (id: string, daysAgo = 1, extra = {}): RedditThing => ({ kind: "t3", data: { name: `t3_${id}`, title: "Question Thread", selftext: "hi", author: "a", created_utc: seconds(daysAgo), score: 3, num_comments: 2, ...extra } });
const comment = (id: string, extra = {}): RedditThing => ({ kind: "t1", data: { name: `t1_${id}`, link_id: "t3_p", parent_id: "t3_p", body: id, author: "b", created_utc: seconds(0.5), score: 1, replies: "", ...extra } });
const listing = (children: RedditThing[], after: string | null = null) => ({ data: { children, after } });

test("posts and comments become rows; deleted ones are flagged", () => {
  const row = toItem(post("p"));
  assert.deepEqual([row.id, row.thread_id, row.parent_id, row.category, row.expected, row.deleted], ["t3_p", "t3_p", null, "questions", 2, false]);
  assert.equal(toItem(post("p", 1, { removed_by_category: "moderator" })).deleted, true);
  const gone = toItem(comment("c", { body: "[removed]", author: "[deleted]" }));
  assert.deepEqual([gone.deleted, gone.author, gone.thread_id, gone.category], [true, null, "t3_p", ""]);
  assert.equal(toItem(comment("c", { body: "a\u0000b" })).body, "ab");
  assert.equal(churningCategory("Bank Account Bonus Week of December 21"), "bank-bonuses");
  assert.equal(churningCategory("Chase changed its rules"), "other");
});

test("nested replies are flattened and unreturned ones listed once", () => {
  const { items, more } = flattenComments([
    comment("a", { replies: listing([comment("b", { parent_id: "t1_a", replies: listing([{ kind: "more", data: { children: [], parent_id: "t1_b" } }]) })]) }),
    { kind: "more", data: { children: ["a", "x", "y"], parent_id: "t3_p" } },
  ]);
  assert.deepEqual(items.map((item) => item.id).sort(), ["t1_a", "t1_b"]);
  assert.deepEqual(more.sort(), ["t1_b", "x", "y"], "t1_b continues a chain; a is already here");
});

test("threads are read less often as they age", () => {
  const wait = (daysAgo: number) => (Date.parse(nextRead(new Date(seconds(daysAgo) * 1000).toISOString(), NOW)) - NOW) / 86400_000;
  assert.deepEqual([wait(1), wait(5), wait(20), wait(90)], [0, 0.25, 3, 30]);
});

test("search options are limited to known values", () => {
  assert.deepEqual(churningQuery(new URLSearchParams("q= ink &days=30&sort=new&category=news&page=2")), { p_query: "ink", p_days: 30, p_category: "news", p_sort: "new", p_page: 2 });
  assert.deepEqual(churningQuery(new URLSearchParams("days=-1&sort=drop&category=constructor&page=0")), { p_query: "", p_days: null, p_category: null, p_sort: "best", p_page: 1 });
});

/** The database functions' behavior in memory. */
function store(meta: Record<string, string> = {}, due: { id: string; created: string }[] = [], stale: string[] = []) {
  const items = new Map<string, unknown>();
  const pending = new Set<string>();
  const done: Record<string, unknown>[] = [];
  const calls: string[] = [];
  const rpc = (async (name: string, args: Record<string, never> = {}) => {
    calls.push(name);
    if (name === "status") return { meta };
    if (name === "note") return void Object.assign(meta, args.p_values);
    if (name === "due") return due;
    if (name === "stale") return stale;
    if (name === "prune") return 0;
    if (name === "pending") return [...pending];
    if (name === "thread_done") return void done.push(args);
    for (const item of args.p_items as { id: string }[]) items.set(item.id, item);
    for (const child of (args.p_more ?? []) as string[]) pending.add(child);
    for (const child of (args.p_done ?? []) as string[]) pending.delete(child);
  }) as unknown as Rpc;
  return { rpc, items, meta, done, calls, pending };
}
const reddit = (answer: (path: string, params: Record<string, unknown>) => unknown) => {
  const seen: string[] = [];
  return { seen, requests: 0, get: (async (path: string, params: Record<string, unknown> = {}) => { seen.push(path); return answer(path, params); }) as RedditClient["get"] };
};
const thread = { id: "t3_p", created: new Date(seconds(1) * 1000).toISOString() };

test("a refresh reads new posts, whole threads and old items", async () => {
  const db = store({}, [thread], ["t1_old"]);
  const client = reddit((path, params) => {
    if (path === "/r/churning/new") return params.after ? listing([post("ancient", 400)], "z") : listing([post("p")], "next");
    if (path === "/api/morechildren") return { json: { errors: [], data: { things: [comment("x")] } } };
    if (path === "/api/info") return listing([comment("old")]);
    return [listing([]), listing(params.comment ? [comment("deep")] : [comment("a"), { kind: "more", data: { children: ["x", "gone"], parent_id: "t3_p" } }, { kind: "more", data: { children: [], parent_id: "t1_a" } }])];
  });
  const result = await refreshChurning(db.rpc, client, () => NOW);
  assert.deepEqual([result.threads, result.rechecked, result.finished, result.error], [1, 1, true, null]);
  assert.deepEqual([...db.items.keys()].sort(), ["t1_a", "t1_deep", "t1_old", "t1_x", "t3_p"], "nothing over a year old");
  assert.equal(db.pending.size, 0, "a comment Reddit doesn't return isn't asked for forever");
  assert.equal(db.meta.updated, new Date(NOW).toISOString());

  client.seen.length = 0;
  await refreshChurning(db.rpc, client, () => NOW + 3_600_000);
  assert.equal(client.seen.filter((path) => path === "/r/churning/new").length, 1, "within a day only the newest page is read");
});

test("running out of time keeps what was saved and isn't an error", async () => {
  const db = store({}, [thread]);
  const result = await refreshChurning(db.rpc, reddit((path) => { if (path === "/r/churning/new") return listing([post("p")]); throw new OutOfTime(); }), () => NOW);
  assert.deepEqual([result.finished, result.error, db.items.size, db.done.length, db.meta.updated], [false, null, 1, 0, undefined]);
});

test("one bad thread is put off; repeated failures stop the run and are recorded", async () => {
  const failing = (path: string) => { if (path === "/r/churning/new") return listing([post("p")]); throw new RedditError("HTTP 403"); };
  const one = store({}, [thread]);
  assert.deepEqual([(await refreshChurning(one.rpc, reddit(failing), () => NOW)).error, one.done[0].p_error], [null, "HTTP 403"]);
  const many = store({}, Array.from({ length: 9 }, () => thread));
  const result = await refreshChurning(many.rpc, reddit(failing), () => NOW);
  assert.equal(many.done.length, 5);
  assert.match(result.error!, /repeated failures/);
  assert.equal(many.meta.error, result.error);
  assert.equal(many.meta.updated, undefined);
});

test("the Reddit client paces itself, retries, renews its token and stops at the deadline", async () => {
  let clock = 0;
  const waits: number[] = [];
  const answers = [
    Response.json({ access_token: "one", expires_in: 3600 }),
    new Response("", { status: 503 }),
    new Response("", { status: 401 }),
    Response.json({ access_token: "two", expires_in: 3600 }),
    Response.json({ ok: 1 }, { headers: { "x-ratelimit-remaining": "100", "x-ratelimit-reset": "60" } }),
    Response.json({ ok: 2 }),
  ];
  const auth: (string | undefined)[] = [];
  const env = { REDDIT_CLIENT_ID: "id", REDDIT_CLIENT_SECRET: "secret", REDDIT_USER_AGENT: "agent" };
  const client = new RedditClient({
    env, deadline: 5000, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; },
    fetch: (async (_url: string, init: RequestInit) => { auth.push((init.headers as Record<string, string>).Authorization); return answers.shift()!; }) as unknown as typeof fetch,
  });
  assert.deepEqual(await client.get("/x"), { ok: 1 });
  assert.deepEqual(await client.get("/x"), { ok: 2 });
  assert.deepEqual(waits, [1000, 600]);
  assert.equal(auth.at(-1), "Bearer two");
  clock = 5000;
  await assert.rejects(client.get("/x"), OutOfTime);
  assert.throws(() => new RedditClient({ env: {} }), RedditError);
});
