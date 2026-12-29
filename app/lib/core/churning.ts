/** r/churning archive: turning Reddit's answers into rows, and how often to read a thread again. */

export type RedditThing = { kind: string; data: Record<string, unknown> };
export type RedditListing = { data: { children: RedditThing[]; after?: string | null } };

export type ChurningItem = {
  id: string; // t3_ post, t1_ comment
  thread_id: string;
  parent_id: string | null; // null for posts
  title: string;
  body: string;
  author: string | null;
  created: string;
  score: number;
  category: string; // posts only
  deleted: boolean;
  expected?: number; // Reddit's comment count, posts only
};

export type ChurningHit = {
  id: string; thread_id: string; thread_title: string | null; posted: string; author: string | null; score: number;
  replying_to: string | null; body: string; replies: number; url: string; total_matches: number; any_word_only: boolean;
};
export type ChurningComment = { depth: number; id: string; author: string | null; posted: string; score: number; body: string; requested: boolean };
export type ChurningStatus = {
  configured: boolean; items: number; oldest: string | null; newest: string | null; waiting: number; failing: number;
  meta: { updated?: string; ran?: string; error?: string };
};

export const CHURNING_CATEGORIES: Record<string, string> = {
  questions: "Questions",
  news: "News and updates",
  "data-points": "Data points",
  "bank-bonuses": "Bank bonuses",
  "which-card": "What card should I get?",
  spending: "Manufactured spending",
  "trip-reports": "Trip reports",
  frustration: "Frustration Friday",
  "off-topic": "Off topic",
  other: "Standalone posts",
};
export const CHURNING_SORTS = ["best", "new", "top"] as const;
export type ChurningSort = (typeof CHURNING_SORTS)[number];

const TITLES: [RegExp, string][] = [
  [/^question thread|^daily question/i, "questions"],
  [/^news and updates/i, "news"],
  [/^data points/i, "data-points"],
  [/^bank (account )?bonus/i, "bank-bonuses"],
  [/^what card should i get/i, "which-card"],
  [/^manufactured spending/i, "spending"],
  [/^trip report/i, "trip-reports"],
  [/^frustration friday/i, "frustration"],
  [/off topic/i, "off-topic"],
];

export function churningCategory(title: string) {
  return TITLES.find(([pattern]) => pattern.test(title))?.[1] ?? "other";
}

const text = (value: unknown) => (typeof value === "string" ? value : "").replaceAll("\u0000", ""); // Postgres can't store NUL

export function toItem({ kind, data }: RedditThing): ChurningItem {
  const isPost = kind === "t3";
  const title = text(data.title);
  const body = text(isPost ? data.selftext : data.body);
  return {
    id: String(data.name),
    thread_id: String(isPost ? data.name : data.link_id),
    parent_id: isPost ? null : String(data.parent_id),
    title,
    body,
    author: !data.author || data.author === "[deleted]" ? null : String(data.author),
    created: new Date(Number(data.created_utc) * 1000).toISOString(),
    score: Number(data.score) || 0,
    category: isPost ? churningCategory(title) : "",
    deleted: Boolean(data.removed_by_category) || body === "[deleted]" || body === "[removed]",
    ...(isPost && { expected: Number(data.num_comments) || 0 }),
  };
}

/** Every comment in a (nested) answer, plus the ids Reddit only mentioned ("load more"). */
export function flattenComments(things: RedditThing[]) {
  const items: ChurningItem[] = [];
  const more = new Set<string>();
  const stack = [...things];
  for (let thing = stack.pop(); thing; thing = stack.pop()) {
    const { kind, data } = thing;
    if (kind === "t1") {
      items.push(toItem(thing));
      if (data.replies && typeof data.replies === "object") stack.push(...(data.replies as RedditListing).data.children);
    } else if (kind === "more") {
      const children = data.children as string[] | undefined;
      // An empty list means the chain is too deep and continues below its parent.
      if (children?.length) children.forEach((child) => more.add(child));
      else if (String(data.parent_id).startsWith("t1_")) more.add(String(data.parent_id));
    }
  }
  const have = new Set(items.map((item) => item.id.slice(3)));
  return { items, more: [...more].filter((child) => !have.has(child)) };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** When to read a thread again. Older ones are also read early when their comment count goes up. */
export function nextRead(created: string, now: number) {
  const age = now - Date.parse(created);
  const wait = age < 2 * DAY ? 0 : age < 7 * DAY ? 6 * HOUR : age < 30 * DAY ? 3 * DAY : 30 * DAY;
  return new Date(now + wait).toISOString();
}

/** Search options from a query string; anything unknown falls back to the default. */
export function churningQuery(params: URLSearchParams) {
  const days = Number(params.get("days"));
  const page = Number(params.get("page"));
  const sort = params.get("sort") as ChurningSort;
  const category = params.get("category") ?? "";
  return {
    p_query: (params.get("q") ?? "").trim().slice(0, 200),
    p_days: Number.isInteger(days) && days > 0 && days <= 365 ? days : null,
    p_category: Object.hasOwn(CHURNING_CATEGORIES, category) ? category : null,
    p_sort: CHURNING_SORTS.includes(sort) ? sort : "best",
    p_page: Number.isInteger(page) && page > 0 && page <= 100 ? page : 1,
  };
}
