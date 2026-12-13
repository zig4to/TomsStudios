-- Šeri: povezava za prejem (obratno od 013). Uporabnik ustvari povezavo
-- posli.html?t=<token> in jo pošlje komurkoli; ta (brez računa) naloži datoteke,
-- ki prispejo lastniku povezave in po želji še drugim izbranim osebam v Bitneverse
-- (seznam določi lastnik ob ustvarjanju, gost med njimi izbira).
--
-- Gost nima prijave: vse gre prek Edge Function R2 (dejanja req_*, service role),
-- zato anon do tabel nima dostopa. Datoteke so v R2 pod seri/<owner_id>/<uuid>
-- (lifecycle seri/ 2 dni, omejitev prostora r2_objects), prejemniki jih dobijo kot
-- običajne vrstice v seri_transfers (sender_id = lastnik, guest = true). Idempotentno.

create table if not exists public.seri_requests (
  id uuid primary key default gen_random_uuid(),
  -- 32 hex znakov (122 naključnih bitov)
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- dodatni prejemniki (lastnik prejme vedno)
  recipients uuid[] not null default '{}' check (cardinality(recipients) <= 50),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);
create index if not exists seri_requests_owner_idx on public.seri_requests (owner_id, created_at desc);

-- Datoteke, ki jih je gost naložil prek povezave (pred pošiljanjem in po njem).
create table if not exists public.seri_request_files (
  path text primary key check (char_length(path) <= 200),
  request_id uuid not null references public.seri_requests (id) on delete cascade,
  size bigint not null check (size >= 0 and size <= 2147483648),
  sent boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists seri_request_files_req_idx on public.seri_request_files (request_id);

alter table public.seri_requests enable row level security;
alter table public.seri_request_files enable row level security;
revoke all on public.seri_requests from anon;
revoke all on public.seri_request_files from anon, authenticated;

drop policy if exists "seri_requests_select" on public.seri_requests;
create policy "seri_requests_select" on public.seri_requests
  for select to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "seri_requests_insert" on public.seri_requests;
create policy "seri_requests_insert" on public.seri_requests
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and expires_at <= now() + interval '7 days 5 minutes'
    and not public.hub_is_blocked()
  );

drop policy if exists "seri_requests_delete" on public.seri_requests;
create policy "seri_requests_delete" on public.seri_requests
  for delete to authenticated using (owner_id = (select auth.uid()));

-- Prejemnik vidi, da je datoteko poslal gost prek povezave (in njegovo ime, če ga je vpisal).
alter table public.seri_transfers add column if not exists guest boolean not null default false;
alter table public.seri_transfers add column if not exists guest_name text check (char_length(guest_name) <= 60);

-- Uporabniki sami ne morejo vstaviti „gostujoče“ vrstice (te vstavlja samo Edge Function).
drop policy if exists "seri_transfers_insert" on public.seri_transfers;
create policy "seri_transfers_insert" on public.seri_transfers
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and split_part(path, '/', 1) = (select auth.uid())::text
    and expires_at <= now() + interval '24 hours 5 minutes'
    and guest = false and guest_name is null
    and not public.hub_is_blocked(sender_id)
    and not public.hub_is_blocked(recipient_id)
  );
