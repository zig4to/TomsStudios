-- Šeri: deljena povezava za ljudi brez Bitneverse računa (velja 24 ur).
-- Pošiljatelj v Šeriju izbere prejemnika »Povezava«; po nalaganju se ustvari
-- vrstica v seri_shares z naključnim žetonom (token) in seznam datotek v
-- seri_share_files. Povezava deli.html?t=<token> odpre javno stran, ki seznam in
-- podpisane URL-je dobi prek Edge Function R2 (dejanje share_get, service role),
-- zato anon do tabel nima dostopa.
--
-- Datoteke so v R2 pod seri/<sender_id>/<uuid> → veljata obstoječe lifecycle
-- pravilo (seri/ 2 dni) in omejitev prostora (r2_objects). Idempotentno.

create table if not exists public.seri_shares (
  id uuid primary key default gen_random_uuid(),
  -- 32 hex znakov (122 naključnih bitov), brez razširitve pgcrypto
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  sender_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create index if not exists seri_shares_sender_idx on public.seri_shares (sender_id, created_at desc);

create table if not exists public.seri_share_files (
  id uuid primary key default gen_random_uuid(),
  share_id uuid not null references public.seri_shares (id) on delete cascade,
  path text not null check (char_length(path) <= 200),
  name text not null check (char_length(name) between 1 and 255),
  size bigint not null check (size >= 0 and size <= 2147483648),
  mime text check (char_length(mime) <= 255),
  r2 boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists seri_share_files_share_idx on public.seri_share_files (share_id);

alter table public.seri_shares enable row level security;
alter table public.seri_share_files enable row level security;
revoke all on public.seri_shares from anon;
revoke all on public.seri_share_files from anon;

-- Pošiljatelj: samo svoja deljenja.
drop policy if exists "seri_shares_select" on public.seri_shares;
create policy "seri_shares_select" on public.seri_shares
  for select to authenticated using (sender_id = (select auth.uid()));

drop policy if exists "seri_shares_insert" on public.seri_shares;
create policy "seri_shares_insert" on public.seri_shares
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and expires_at <= now() + interval '24 hours 5 minutes'
    and not public.hub_is_blocked()
  );

drop policy if exists "seri_shares_delete" on public.seri_shares;
create policy "seri_shares_delete" on public.seri_shares
  for delete to authenticated using (sender_id = (select auth.uid()));

-- Datoteke deljenja: samo v svoje deljenje in samo iz svoje mape.
drop policy if exists "seri_share_files_select" on public.seri_share_files;
create policy "seri_share_files_select" on public.seri_share_files
  for select to authenticated
  using (exists (select 1 from public.seri_shares s where s.id = share_id and s.sender_id = (select auth.uid())));

drop policy if exists "seri_share_files_insert" on public.seri_share_files;
create policy "seri_share_files_insert" on public.seri_share_files
  for insert to authenticated
  with check (
    split_part(path, '/', 1) = (select auth.uid())::text
    and exists (select 1 from public.seri_shares s where s.id = share_id and s.sender_id = (select auth.uid()))
  );

drop policy if exists "seri_share_files_delete" on public.seri_share_files;
create policy "seri_share_files_delete" on public.seri_share_files
  for delete to authenticated
  using (exists (select 1 from public.seri_shares s where s.id = share_id and s.sender_id = (select auth.uid())));
