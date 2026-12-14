-- Push obvestila prek huba: ena vrstica na napravo (endpoint), na kateri je
-- uporabnik v Bitneverse vklopil obvestila. Za zdaj jih pošilja samo funkcija
-- notify-event iz masCajt (nov dogodek), zato lahko kdor ima nameščen samo hub
-- dobi obvestila o dogodkih, ne da bi namestil še koledar.
--
-- Naročnina pripada service workerju huba (sw.js), ne koledarju: brskalnik
-- vsako naročnino veže na eno registracijo SW, zato je koledarjeve vrstice
-- (kv_store "push:*") hub ne more uporabiti in obratno. Podpisane so z istim
-- VAPID ključem, zato funkcija ne potrebuje novih skrivnosti. Idempotentno.

create table if not exists public.hub_push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text,                      -- ime iz računa, le za log in staro ujemanje po imenu
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists hub_push_subscriptions_user_idx on public.hub_push_subscriptions (user_id);
alter table public.hub_push_subscriptions enable row level security;

-- Vsak vidi in ureja samo svoje naprave. Blokiran uporabnik ne more dodati
-- nove; obstoječe mu pošiljanje itak izpusti (hub_push_targets).
drop policy if exists "hub_push_select" on public.hub_push_subscriptions;
create policy "hub_push_select" on public.hub_push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "hub_push_insert" on public.hub_push_subscriptions;
create policy "hub_push_insert" on public.hub_push_subscriptions
  for insert to authenticated
  with check (user_id = (select auth.uid()) and not public.hub_is_blocked());

drop policy if exists "hub_push_update" on public.hub_push_subscriptions;
create policy "hub_push_update" on public.hub_push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and not public.hub_is_blocked());

drop policy if exists "hub_push_delete" on public.hub_push_subscriptions;
create policy "hub_push_delete" on public.hub_push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.hub_push_subscriptions to authenticated;

-- Komu poslati obvestilo aplikacije p_app: naprave uporabnikov, ki imajo do nje
-- dostop po isti logiki kot has_app_access() (admin ali app_access, nikoli
-- blokiran). Tako obvestilo ne doseže nekoga, ki mu je admin dostop odvzel,
-- čeprav je naročnino vklopil prej. Kliče samo service_role (Edge Function).
create or replace function public.hub_push_targets(p_app text)
returns table (endpoint text, user_id uuid, name text, p256dh text, auth text)
language sql stable security definer set search_path = public as $$
  select s.endpoint, s.user_id, s.name, s.p256dh, s.auth
  from hub_push_subscriptions s
  where not exists (select 1 from blocked_users b where b.user_id = s.user_id)
    and (exists (select 1 from admins a where a.user_id = s.user_id)
         or exists (select 1 from app_access x where x.user_id = s.user_id and x.app_id = p_app));
$$;
revoke all on function public.hub_push_targets(text) from public, anon, authenticated;
grant execute on function public.hub_push_targets(text) to service_role;
