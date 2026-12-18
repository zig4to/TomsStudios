-- Beer Counter: zunanji (gosti brez računa). Član huba doda osebo z imenom;
-- nato ji lahko vsak šteje pijače kot drugim. beer_drinkers dobi svoj id
-- (obstoječi udeleženci: id = user_id, da dogodki ostanejo veljavni).

alter table public.beer_drinkers add column if not exists id uuid;
update public.beer_drinkers set id = user_id where id is null;
alter table public.beer_drinkers alter column id set default gen_random_uuid();
alter table public.beer_drinkers alter column id set not null;
alter table public.beer_drinkers add column if not exists name text;
alter table public.beer_drinkers add column if not exists added_by uuid default auth.uid() references auth.users (id) on delete set null;
update public.beer_drinkers set added_by = user_id where added_by is null;

alter table public.beer_events drop constraint if exists beer_events_target_id_fkey;
alter table public.beer_drinkers drop constraint if exists beer_drinkers_pkey;
alter table public.beer_drinkers add primary key (id);
alter table public.beer_drinkers alter column user_id drop default;
alter table public.beer_drinkers alter column user_id drop not null;
alter table public.beer_drinkers add constraint beer_drinkers_user_key unique (user_id);
alter table public.beer_drinkers add constraint beer_drinkers_who check (
  user_id is not null or (name is not null and char_length(trim(name)) between 1 and 40)
);
create unique index if not exists beer_drinkers_guest_name_key
  on public.beer_drinkers (lower(trim(name))) where user_id is null;
create index if not exists beer_drinkers_added_by_idx on public.beer_drinkers (added_by);

alter table public.beer_events add constraint beer_events_target_id_fkey
  foreign key (target_id) references public.beer_drinkers (id) on delete cascade;

-- član doda sebe (»Začni piti«) ali gosta; gosta lahko doda le, kdor že pije
drop policy if exists "beer_drinkers_insert" on public.beer_drinkers;
create policy "beer_drinkers_insert" on public.beer_drinkers
  for insert to authenticated
  with check (
    not public.hub_is_blocked()
    and added_by = (select auth.uid())
    and (
      user_id = (select auth.uid())
      or (user_id is null and exists (
        select 1 from public.beer_drinkers d where d.user_id = (select auth.uid())
      ))
    )
  );

drop function if exists public.beer_totals();
create function public.beer_totals()
returns table (id uuid, user_id uuid, name text, added_by uuid, joined_at timestamptz, beer int, shot int, wine int)
language sql
stable
set search_path = public
as $$
  select d.id, d.user_id, d.name, d.added_by, d.joined_at,
    coalesce(sum(e.delta) filter (where e.drink = 'beer'), 0)::int,
    coalesce(sum(e.delta) filter (where e.drink = 'shot'), 0)::int,
    coalesce(sum(e.delta) filter (where e.drink = 'wine'), 0)::int
  from public.beer_drinkers d
  left join public.beer_events e on e.target_id = d.id
  group by d.id;
$$;
revoke all on function public.beer_totals() from public, anon;
grant execute on function public.beer_totals() to authenticated;
