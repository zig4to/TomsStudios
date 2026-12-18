-- Pub Crawl Counter: pijače lahko vnaša samo zase (in za zunanje, ki jih je sam dodal).
drop policy if exists "beer_events_insert" on public.beer_events;
create policy "beer_events_insert" on public.beer_events
  for insert to authenticated
  with check (
    actor_id = (select auth.uid())
    and not public.hub_is_blocked()
    and exists (
      select 1 from public.beer_drinkers d
      where d.id = target_id
        and (d.user_id = (select auth.uid())
          or (d.user_id is null and d.added_by = (select auth.uid())))
    )
  );
