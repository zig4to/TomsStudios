-- Šeri, povezava za prejem: stikalo »Dovoli izbiro vseh uporabnikov«.
-- allow_all = true → gost na posli.html izbira med vsemi (neblokiranimi) uporabniki
-- Bitneverse, ne samo med prejemniki, ki jih je določil lastnik. Lastnik ga vklopi
-- v oknu povezave (lahko samo ta stolpec, samo na svoji povezavi). Idempotentno.

alter table public.seri_requests add column if not exists allow_all boolean not null default false;

revoke update on public.seri_requests from authenticated;
grant update (allow_all) on public.seri_requests to authenticated;

drop policy if exists "seri_requests_update" on public.seri_requests;
create policy "seri_requests_update" on public.seri_requests
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and not public.hub_is_blocked());
