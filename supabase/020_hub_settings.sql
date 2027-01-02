-- Skupne nastavitve huba (Nastavitve → Dodatki). Berejo jih vsi prijavljeni,
-- spreminja jih samo admin. Za zdaj: ali je Pub Crawl Counter na domači strani.
create table if not exists public.hub_settings (
  key text primary key,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.hub_settings enable row level security;

create policy "hub_settings_select" on public.hub_settings
  for select to authenticated using (not public.hub_is_blocked());
create policy "hub_settings_update" on public.hub_settings
  for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

insert into public.hub_settings (key, enabled) values ('beer_counter', true)
on conflict (key) do nothing;

-- preklop se na odprtih napravah pozna takoj
alter publication supabase_realtime add table public.hub_settings;
