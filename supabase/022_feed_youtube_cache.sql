-- Zadetki iskanja YouTube kanalov (feed-search, { youtube: true }). YouTube Data API dovoli
-- približno 100 iskanj na dan za vse skupaj, zato se isto iskanje 30 dni bere od tu.
-- Brez politik RLS: bere in piše samo Edge Function.
create table public.feed_youtube_cache (
  query text primary key,
  results jsonb not null,
  user_id uuid references auth.users (id) on delete set null, -- za dnevno omejitev na uporabnika
  created_at timestamptz not null default now()
);
create index feed_youtube_cache_user_idx on public.feed_youtube_cache (user_id, created_at);
alter table public.feed_youtube_cache enable row level security;
