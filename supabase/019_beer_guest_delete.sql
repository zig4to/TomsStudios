-- Beer Counter: zunanjega (gosta) lahko odstrani, kdor ga je dodal, ali admin.
-- Njegovi dogodki se izbrišejo z njim (on delete cascade). Člani huba se ne brišejo.
drop policy if exists "beer_drinkers_delete" on public.beer_drinkers;
create policy "beer_drinkers_delete" on public.beer_drinkers
  for delete to authenticated
  using (
    user_id is null
    and not public.hub_is_blocked()
    and (added_by = (select auth.uid()) or public.is_admin())
  );
