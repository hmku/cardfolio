-- Household notes that must not be in this public repo. No API role can reach this schema;
-- agents read it with the Supabase connector: select body from private.notes where key = 'todo';
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;
create table private.notes (
  key text primary key,
  body text not null,
  updated_at timestamptz not null default now()
);
alter table private.notes enable row level security;
revoke all on private.notes from public, anon, authenticated, service_role;
comment on table private.notes is 'Private counterpart of the public repo''s TODO.md and AGENTS.md: names, card details, account digits.';
