import type { RedditListing } from "../app/lib/core/churning.ts";

export class RedditError extends Error {}
/** Thrown before a request that wouldn't fit in the run's time; the next run carries on. */
export class OutOfTime extends Error {}

type Options = { deadline?: number; fetch?: typeof fetch; now?: () => number; sleep?: (ms: number) => Promise<unknown>; env?: Record<string, string | undefined> };

export function redditConfigured(env: Record<string, string | undefined> = process.env) {
  return Boolean(env.REDDIT_CLIENT_ID && env.REDDIT_CLIENT_SECRET && env.REDDIT_USER_AGENT);
}

/** Read-only client for Reddit's official API that paces itself by the rate-limit headers. */
export class RedditClient {
  requests = 0;
  private token = "";
  private expires = 0;
  private notBefore = 0;
  private readonly options: Required<Options>;

  constructor(options: Options = {}) {
    this.options = {
      deadline: Infinity, fetch: globalThis.fetch, now: Date.now, env: process.env,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), ...options,
    };
    if (!redditConfigured(this.options.env)) throw new RedditError("Reddit's API key isn't set up");
  }

  private async send(url: string, init: RequestInit) {
    const { fetch, now, sleep, deadline, env } = this.options;
    let problem = "";
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const wait = Math.max(0, this.notBefore - now());
      if (now() + wait >= deadline) throw new OutOfTime(problem || "Out of time");
      if (wait) await sleep(wait);
      this.requests += 1;
      let backoff = 1000 * 2 ** attempt;
      try {
        const response = await fetch(url, {
          ...init, cache: "no-store", signal: AbortSignal.timeout(20_000),
          headers: { ...(init.headers as Record<string, string>), "User-Agent": env.REDDIT_USER_AGENT! },
        });
        if (response.status !== 429 && response.status < 500) {
          this.pace(response.headers);
          return response;
        }
        problem = `HTTP ${response.status}`;
        backoff = Math.max(backoff, (Number(response.headers.get("retry-after")) || 0) * 1000);
      } catch (error) {
        problem = error instanceof Error ? error.name : "network error";
      }
      this.notBefore = now() + backoff;
    }
    throw new RedditError(`Reddit is not responding (${problem})`);
  }

  /** Spreads the remaining allowance evenly over the time left in the window. */
  private pace(headers: Headers) {
    const remaining = headers.get("x-ratelimit-remaining");
    const reset = headers.get("x-ratelimit-reset");
    if (remaining === null || reset === null) return;
    const gap = (Number(reset) * 1000) / Math.max(Number(remaining), 1);
    if (Number.isFinite(gap)) this.notBefore = this.options.now() + gap;
  }

  private async login() {
    const { env, now } = this.options;
    const response = await this.send("https://www.reddit.com/api/v1/access_token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${env.REDDIT_CLIENT_ID}:${env.REDDIT_CLIENT_SECRET}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const answer = await response.json().catch(() => ({})) as { access_token?: string; expires_in?: number };
    if (!response.ok || !answer.access_token) throw new RedditError(`Reddit rejected the API key (HTTP ${response.status})`);
    this.token = answer.access_token;
    this.expires = now() + ((answer.expires_in ?? 3600) - 60) * 1000;
  }

  async get<T = RedditListing>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const query = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])), raw_json: "1" });
    for (let attempt = 0; ; attempt += 1) {
      if (!this.token || this.options.now() >= this.expires) await this.login();
      const response = await this.send(`https://oauth.reddit.com${path}?${query}`, { headers: { Authorization: `Bearer ${this.token}` } });
      if (response.status === 401 && attempt === 0) { this.token = ""; continue; }
      if (!response.ok) throw new RedditError(`Reddit answered HTTP ${response.status} for ${path}`);
      return await response.json() as T;
    }
  }
}
