-- Beer Counter: plošča nad klepetom. Uporabnik se pridruži z »Začni piti«
-- (vrstica v beer_drinkers), nato lahko vsak vsakemu doda ali odvzame pivo,
-- žganico ali vino. Števec se nikoli ne ponastavi: stanje je vsota dogodkov.

-- 1) Udeleženci (kdo je pritisnil »Začni piti«)
create table if not exists public.beer_drinkers (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now()
);
alter table public.beer_drinkers enable row level security;

create policy "beer_drinkers_select" on public.beer_drinkers
  for select to authenticated using (not public.hub_is_blocked());
create policy "beer_drinkers_insert" on public.beer_drinkers
  for insert to authenticated
  with check (user_id = (select auth.uid()) and not public.hub_is_blocked());

-- 2) Dogodki: +1 / −1 za eno pijačo enega udeleženca
create table if not exists public.beer_events (
  id uuid primary key default gen_random_uuid(),
  target_id uuid not null references public.beer_drinkers (user_id) on delete cascade,
  actor_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  drink text not null check (drink in ('beer', 'shot', 'wine')),
  delta smallint not null check (delta in (-1, 1)),
  created_at timestamptz not null default now()
);
create index if not exists beer_events_target_idx on public.beer_events (target_id, drink);
create index if not exists beer_events_actor_idx on public.beer_events (actor_id);
create index if not exists beer_events_created_idx on public.beer_events (created_at desc);
alter table public.beer_events enable row level security;

create policy "beer_events_select" on public.beer_events
  for select to authenticated using (not public.hub_is_blocked());
create policy "beer_events_insert" on public.beer_events
  for insert to authenticated
  with check (actor_id = (select auth.uid()) and not public.hub_is_blocked());

-- števec ne gre pod 0
create or replace function public.beer_events_no_negative()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.delta < 0 and (
    select coalesce(sum(e.delta), 0) from public.beer_events e
    where e.target_id = new.target_id and e.drink = new.drink
  ) <= 0 then
    raise exception 'beer counter cannot go below 0';
  end if;
  return new;
end;
$$;
drop trigger if exists beer_events_no_negative on public.beer_events;
create trigger beer_events_no_negative before insert on public.beer_events
  for each row execute function public.beer_events_no_negative();

-- 3) Stanje vseh udeležencev v enem klicu
create or replace function public.beer_totals()
returns table (user_id uuid, joined_at timestamptz, beer int, shot int, wine int)
language sql
stable
set search_path = public
as $$
  select d.user_id, d.joined_at,
    coalesce(sum(e.delta) filter (where e.drink = 'beer'), 0)::int,
    coalesce(sum(e.delta) filter (where e.drink = 'shot'), 0)::int,
    coalesce(sum(e.delta) filter (where e.drink = 'wine'), 0)::int
  from public.beer_drinkers d
  left join public.beer_events e on e.target_id = d.user_id
  group by d.user_id, d.joined_at;
$$;
revoke all on function public.beer_totals() from public, anon;
grant execute on function public.beer_totals() to authenticated;

alter publication supabase_realtime add table public.beer_drinkers;
alter publication supabase_realtime add table public.beer_events;
