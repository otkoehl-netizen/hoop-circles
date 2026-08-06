-- Hoop Circles — shared run data
-- Safe to run more than once (won't error on things that already exist).

create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  park_id text not null,
  time timestamptz not null,
  max_players int not null,
  players jsonb not null default '[]'::jsonb,
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table runs enable row level security;

-- No accounts in this app yet, so anyone can read/create/update runs —
-- matches the current no-login "just show up" model.
drop policy if exists "Public can read runs" on runs;
create policy "Public can read runs" on runs
  for select using (true);

drop policy if exists "Public can create runs" on runs;
create policy "Public can create runs" on runs
  for insert with check (true);

drop policy if exists "Public can update runs" on runs;
create policy "Public can update runs" on runs
  for update using (true) with check (true);

-- Turns on live updates so everyone sees new runs/claims without refreshing.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'runs'
  ) then
    alter publication supabase_realtime add table runs;
  end if;
end $$;
