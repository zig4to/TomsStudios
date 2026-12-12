-- Omejitev skupnega prostora v Cloudflare R2 (10 GB = brezplačni obseg).
-- Edge Function R2 vsako datoteko v R2 zapiše v r2_objects (ob podpisu nalaganja
-- ali kopiji) in jo odstrani ob brisanju. Pred novim nalaganjem sešteje velikosti;
-- če bi nova datoteka presegla mejo, nalaganje zavrne.
--
-- expires_at = kdaj jo R2 zagotovo pobriše (lifecycle seri/ 2 dni, chat/ 31 dni,
-- + 1 dan rezerve, ker R2 briše z zamikom). Do takrat šteje v porabo.
--
-- Tabelo in funkciji uporablja samo Edge Function (service_role); uporabniki
-- nimajo dostopa (RLS brez politik, execute samo za service_role). Idempotentno.

create table if not exists public.r2_objects (
  key text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  size bigint not null check (size >= 0),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists r2_objects_expires_idx on public.r2_objects (expires_at);

alter table public.r2_objects enable row level security;
revoke all on public.r2_objects from anon, authenticated;

-- Rezervira prostor za datoteko. Vrne { ok, used } (used = zasedeno v bajtih).
-- Ključavnica: dve hkratni nalaganji ne moreta skupaj preseči meje.
create or replace function public.r2_reserve(p_key text, p_user uuid, p_size bigint, p_days int, p_quota bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used bigint;
begin
  perform pg_advisory_xact_lock(hashtext('r2_quota'));
  delete from public.r2_objects where expires_at <= now();
  select coalesce(sum(size), 0) into v_used from public.r2_objects where key <> p_key;
  if v_used + p_size > p_quota then
    return jsonb_build_object('ok', false, 'used', v_used);
  end if;
  insert into public.r2_objects (key, user_id, size, expires_at)
  values (p_key, p_user, p_size, now() + make_interval(days => p_days))
  on conflict (key) do update
    set size = excluded.size, expires_at = excluded.expires_at, created_at = now();
  return jsonb_build_object('ok', true, 'used', v_used + p_size);
end;
$$;

-- Sprosti prostor (datoteka izbrisana ali nalaganje ni uspelo).
create or replace function public.r2_release(p_keys text[])
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.r2_objects where key = any (p_keys);
$$;

revoke all on function public.r2_reserve(text, uuid, bigint, int, bigint) from public, anon, authenticated;
revoke all on function public.r2_release(text[]) from public, anon, authenticated;
grant execute on function public.r2_reserve(text, uuid, bigint, int, bigint) to service_role;
grant execute on function public.r2_release(text[]) to service_role;
