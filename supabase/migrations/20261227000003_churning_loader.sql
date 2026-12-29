-- Lets Cardfolio's server fill and read the r/churning archive. The `churning` schema itself stays
-- closed to every API role; the server calls these public.churning_* functions, and only
-- service_role may run them. Lists come back as jsonb so the API's 1,000-row cap can't cut them.
alter table churning.items alter column sig set default ''; -- only the retired uploader used it
alter table churning.items add column checked timestamptz not null default now(); -- when Reddit was last asked about it

create table churning.threads (
  id text primary key,
  expected integer not null default 0,           -- Reddit's own comment count
  fetched timestamptz,                           -- last complete read
  next_fetch timestamptz not null default now(),
  error text
);
create index threads_next_fetch on churning.threads (next_fetch);
-- Comments Reddit mentioned but hasn't returned yet, so an interrupted run can continue.
-- child is a comment id, or t1_<id> for a reply chain that continues below that comment.
create table churning.pending (thread_id text not null, child text not null, primary key (thread_id, child));

alter table churning.items enable row level security;
alter table churning.meta enable row level security;
alter table churning.threads enable row level security;
alter table churning.pending enable row level security;

/* One run at a time: true when this caller got the lease. 0 seconds releases it. */
create function public.churning_lease(p_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into churning.meta as m values ('lease', (now() + make_interval(secs => p_seconds))::text)
  on conflict (key) do update set value = excluded.value
    where p_seconds = 0 or m.value::timestamptz <= now();
  return found;
end $$;

/* Saves items by Reddit id (deleted ones lose their text) and a thread's still-missing comments. */
create function public.churning_save(
  p_items jsonb, p_thread text default null, p_more text[] default '{}', p_done text[] default '{}', p_checked text[] default '{}'
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into churning.items as i (id, thread_id, parent_id, title, body, author, created, score, category, deleted, checked)
  select distinct on (r.id) r.id, r.thread_id, r.parent_id,
    case when r.deleted then case when r.parent_id is null then '[deleted post]' else '' end else r.title end,
    case when r.deleted then '' else r.body end,
    case when r.deleted then null else r.author end,
    r.created, r.score, r.category, r.deleted, now()
  from jsonb_to_recordset(p_items) as r(id text, thread_id text, parent_id text, title text, body text, author text,
    created timestamptz, score integer, category text, deleted boolean)
  on conflict (id) do update set title = excluded.title, body = excluded.body, author = excluded.author,
    score = excluded.score, category = excluded.category, deleted = excluded.deleted, checked = excluded.checked;

  -- Posts carry Reddit's comment count: a higher one means there is something new to read.
  insert into churning.threads as t (id, expected)
  select distinct on (r.id) r.id, r.expected from jsonb_to_recordset(p_items) as r(id text, parent_id text, expected integer)
  where r.parent_id is null and r.expected is not null
  on conflict (id) do update set expected = excluded.expected,
    next_fetch = case when excluded.expected > t.expected then least(t.next_fetch, now()) else t.next_fetch end;

  insert into churning.pending select p_thread, child from unnest(p_more) as child
  where p_thread is not null and not exists (select 1 from jsonb_array_elements(p_items) e where e ->> 'id' = 't1_' || child)
  on conflict do nothing;
  delete from churning.pending where thread_id = p_thread and child = any (p_done);
  -- An item Reddit didn't return isn't proof of deletion: keep it and ask again next time.
  update churning.items set checked = now() where id = any (p_checked);
end $$;

create function public.churning_due() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'created', i.created) order by i.created desc), '[]')
  from churning.threads t join churning.items i on i.id = t.id where t.next_fetch <= now()
$$;

create function public.churning_pending(p_thread text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(child order by child), '[]') from churning.pending where thread_id = p_thread
$$;

create function public.churning_thread_done(p_thread text, p_next timestamptz, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update churning.threads set next_fetch = p_next, error = p_error,
    fetched = case when p_error is null then now() else fetched end where id = p_thread
$$;

/* Items nobody has asked Reddit about for most of a day, oldest check first. */
create function public.churning_stale(p_limit integer) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(id), '[]') from (
    select id from churning.items where not deleted and checked < now() - interval '21 hours' order by checked limit p_limit
  ) s
$$;

/* Drops what is over a year old, but keeps an old post while it has newer comments. */
create function public.churning_prune() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  cutoff timestamptz := now() - interval '365 days';
  expired text[];
begin
  select coalesce(array_agg(i.id), '{}') into expired from churning.items i where i.created < cutoff and not (
    i.parent_id is null and exists (select 1 from churning.items c where c.thread_id = i.id and c.created >= cutoff));
  delete from churning.pending where thread_id = any (expired);
  delete from churning.threads where id = any (expired);
  delete from churning.items where id = any (expired);
  return cardinality(expired);
end $$;

create function public.churning_note(p_values jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into churning.meta select key, value from jsonb_each_text(p_values) where value is not null
  on conflict (key) do update set value = excluded.value
$$;

create function public.churning_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'items', (select count(*) from churning.items),
    'oldest', (select min(created) from churning.items),
    'newest', (select max(created) from churning.items),
    'waiting', (select count(*) from churning.threads where next_fetch <= now()),
    'failing', (select count(*) from churning.threads where error is not null),
    'meta', (select coalesce(jsonb_object_agg(key, value), '{}') from churning.meta where key <> 'lease'))
$$;

create function public.churning_search(
  p_query text, p_days integer default null, p_category text default null, p_sort text default 'best',
  p_limit integer default 20, p_page integer default 1
) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(s)), '[]') from churning.search(p_query, p_days, p_category, p_sort, p_limit, p_page) s
$$;

create function public.churning_thread(p_target text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(t)), '[]') from churning.thread(p_target) t
$$;

revoke all on all tables in schema churning from public, anon, authenticated, service_role;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'churning\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
