create table if not exists ledger (
  id text primary key default 'main',
  payload jsonb not null,
  updated_at timestamptz default now()
);

alter table ledger enable row level security;
drop policy if exists "owner" on ledger;
create policy "owner" on ledger for all using (true) with check (true);

grant select, insert, update, delete on public.ledger to anon, authenticated;

alter publication supabase_realtime add table ledger;
