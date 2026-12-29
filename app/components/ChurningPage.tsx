"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { errorText, type ApiCall } from "../lib/api";
import { CHURNING_CATEGORIES, CHURNING_SORTS, type ChurningComment, type ChurningHit, type ChurningSort, type ChurningStatus } from "../lib/core/churning";
import { parseDate } from "../lib/core/dates";
import { FinanceSection } from "./FinanceShared";

type Search = { q: string; days: string; category: string; sort: ChurningSort };
type Results = { hits: ChurningHit[]; page: number; loading: boolean; error: string; done: boolean };

const EMPTY: Results = { hits: [], page: 0, loading: false, error: "", done: false };
const PERIODS = [["", "Past year"], ["7", "Past week"], ["30", "Past month"], ["90", "Past 3 months"], ["180", "Past 6 months"]];
const SORT_LABELS: Record<ChurningSort, string> = { best: "Best", new: "New", top: "Top" };
const STALE_MS = 6 * 3_600_000;
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });
const showDay = (value: string) => { const date = parseDate(value.slice(0, 10)); return date ? day.format(date) : value; };

function statusText(status: ChurningStatus) {
  if (!status.configured) return "Not collecting yet: Reddit's API key still has to be added in Vercel.";
  const { updated, error } = status.meta;
  if (!updated) return status.items ? `First load in progress: ${status.items.toLocaleString()} posts and comments so far.` : "Waiting for the first hourly run.";
  const when = new Date(updated).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const count = `${status.items.toLocaleString()} posts and comments since ${status.oldest ? showDay(status.oldest) : "the start"}`;
  const stale = Date.now() - Date.parse(updated) > STALE_MS;
  return `${count}. ${stale ? "Out of date: last" : "Last"} complete update ${when}.${error ? ` Latest problem: ${error}` : ""}`;
}

/** Churning tab: keyword search over the last year of r/churning, with each hit's conversation. */
export function ChurningPage({ api }: { api: ApiCall }) {
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState<Search>({ q: "", days: "", category: "", sort: "best" });
  const [results, setResults] = useState<Results>(EMPTY);
  const request = useRef(0);

  useEffect(() => {
    let active = true;
    api<ChurningStatus>("/api/churning").then(
      (value) => { if (active) setStatus(statusText(value)); },
      (reason) => { if (active) setStatus(errorText(reason, "Couldn't check the archive.")); },
    );
    return () => { active = false; };
  }, [api]);

  const load = useCallback(async (next: Search, page: number) => {
    const id = ++request.current;
    if (!next.q) { setResults(EMPTY); return; }
    setResults((current) => ({ ...(page === 1 ? EMPTY : current), loading: true, error: "" }));
    try {
      const { hits } = await api<{ hits: ChurningHit[] }>(`/api/churning?${new URLSearchParams({ ...next, page: String(page) })}`, { fallback: "Couldn't search r/churning." });
      if (id !== request.current) return;
      setResults((current) => {
        const all = page === 1 ? hits : [...current.hits, ...hits.filter((hit) => !current.hits.some((seen) => seen.id === hit.id))];
        return { hits: all, page, loading: false, error: "", done: !hits.length || page * 20 >= hits[0].total_matches };
      });
    } catch (reason) {
      if (id === request.current) setResults((current) => ({ ...current, loading: false, error: errorText(reason, "Couldn't search r/churning.") }));
    }
  }, [api]);

  const run = (patch: Partial<Search>) => {
    const next = { ...search, q: text.trim(), ...patch };
    setSearch(next);
    void load(next, 1);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); run({}); };
  const { hits, loading, error, page, done } = results;

  return (
    <FinanceSection title="r/churning" error={error} onRetry={() => void load(search, page + 1)}>
      <form className="txn-toolbar" role="search" onSubmit={submit}>
        <input className="search txn-search" type="search" aria-label="Search r/churning" placeholder={"ink \"lifetime language\" -biz"} value={text} onChange={(event) => setText(event.target.value)} />
        <select className="txn-select" aria-label="Period" value={search.days} onChange={(event) => run({ days: event.target.value })}>
          {PERIODS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select className="txn-select" aria-label="Thread type" value={search.category} onChange={(event) => run({ category: event.target.value })}>
          <option value="">All threads</option>
          {Object.entries(CHURNING_CATEGORIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <div className="seg" role="group" aria-label="Sort">
          {CHURNING_SORTS.map((sort) => <button key={sort} type="button" aria-pressed={search.sort === sort} onClick={() => run({ sort })}>{SORT_LABELS[sort]}</button>)}
        </div>
        <button className="btn primary" type="submit">Search</button>
      </form>
      <p className="hint">{status || "Checking the archive…"} Every word must match; use quotes for a phrase and -word to leave one out.</p>

      {hits.length > 0 && <p className="hint" role="status">{hits[0].total_matches.toLocaleString()} {hits[0].total_matches === 1 ? "match" : "matches"}{hits[0].any_word_only ? " for any of these words (nothing has all of them)" : ""}</p>}
      {hits.length > 0 && <ul className="finance-list">{hits.map((hit) => <Hit key={hit.id} hit={hit} api={api} />)}</ul>}
      {loading && <p className="hint" role="status">Searching…</p>}
      {!loading && !error && page > 0 && hits.length === 0 && <div className="empty">Nothing in the last year matches. Try fewer words, or the community&rsquo;s short names (CIU, ABP, NLL).</div>}
      {!loading && !done && page > 0 && hits.length > 0 && <button type="button" className="btn" onClick={() => void load(search, page + 1)}>Show more</button>}
    </FinanceSection>
  );
}

function Hit({ hit, api }: { hit: ChurningHit; api: ApiCall }) {
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<ChurningComment[] | null>(null);
  const [error, setError] = useState("");

  function toggle() {
    setOpen(!open);
    if (open || comments) return;
    setError("");
    api<{ comments: ChurningComment[] }>(`/api/churning?thread=${hit.id}`, { fallback: "Couldn't open the conversation." })
      .then((value) => setComments(value.comments), (reason) => setError(errorText(reason, "Couldn't open the conversation.")));
  }

  return (
    <li className="churn-hit">
      <div className="churn-meta">
        <strong>{hit.thread_title || "Untitled thread"}</strong>
        <span>{showDay(hit.posted)} · {hit.author ?? "deleted"} · {hit.score} {hit.score === 1 ? "point" : "points"}</span>
      </div>
      {open && comments ? comments.map((comment) => (
        <div key={comment.id} className={`churn-comment${comment.requested ? " requested" : ""}`} style={{ marginLeft: Math.min(Math.max(comment.depth, 0), 6) * 12 }}>
          <small>{comment.depth < 0 ? "Thread" : comment.author ?? "deleted"} · {showDay(comment.posted)} · {comment.score}</small>
          <p>{comment.body}</p>
        </div>
      )) : <>
        {hit.replying_to && <p className="churn-parent">Replying to: {hit.replying_to}</p>}
        <p className="churn-body">{hit.body}</p>
      </>}
      {open && !comments && <p className="hint" role="status">{error || "Loading the conversation…"}</p>}
      <div className="churn-actions">
        <button type="button" className="btn small" aria-expanded={open} onClick={toggle}>{open ? "Hide conversation" : `Conversation${hit.replies ? ` (${hit.replies} ${hit.replies === 1 ? "reply" : "replies"})` : ""}`}</button>
        <a className="btn small" href={hit.url} target="_blank" rel="noreferrer">Open on Reddit</a>
      </div>
    </li>
  );
}
