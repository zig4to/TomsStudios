-- Feed (feed.html): vsak uporabnik si izbere vire (YouTube Shorts in videi, članki prek RSS).
-- Vnose bere in shranjuje Edge Function `feed`; uporabnik vidi samo vnose svojih naročnin.

create table public.feed_sources (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('article', 'video', 'shorts')),
  title text not null,
  category text not null,
  feed_url text not null unique,
  channel_id text,                          -- YouTube kanal
  featured boolean not null default false,  -- v izboru za vse
  added_by uuid references auth.users (id) on delete set null,
  fetched_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create table public.feed_subs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_id uuid not null references public.feed_sources (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, source_id)
);
create index feed_subs_source_idx on public.feed_subs (source_id);
create index feed_sources_added_by_idx on public.feed_sources (added_by);
create table public.feed_items (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.feed_sources (id) on delete cascade,
  guid text not null,
  url text not null,
  title text not null,
  summary text,
  image text,
  video_id text,
  published_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (source_id, guid)
);
create index feed_items_source_published_idx on public.feed_items (source_id, published_at desc);

alter table public.feed_sources enable row level security;
alter table public.feed_subs enable row level security;
alter table public.feed_items enable row level security;

-- Vir, ki ga je dodal nekdo drug, je njegova stvar: vidijo ga samo naročeni.
create policy "feed_sources_select" on public.feed_sources
  for select to authenticated
  using (not public.hub_is_blocked() and (
    featured or added_by = (select auth.uid())
    or exists (select 1 from public.feed_subs s where s.source_id = id and s.user_id = (select auth.uid()))
  ));

-- security definer: sicer bi se pravili feed_subs in feed_sources klicali v krogu
create function public.feed_can_subscribe(p_source uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from feed_sources
    where id = p_source and (featured or added_by = auth.uid()));
$$;
revoke all on function public.feed_can_subscribe(uuid) from public, anon;
grant execute on function public.feed_can_subscribe(uuid) to authenticated;

create policy "feed_subs_select" on public.feed_subs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "feed_subs_insert" on public.feed_subs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and not public.hub_is_blocked() and public.feed_can_subscribe(source_id));
create policy "feed_subs_delete" on public.feed_subs
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "feed_items_select" on public.feed_items
  for select to authenticated
  using (not public.hub_is_blocked() and exists (
    select 1 from public.feed_subs s where s.source_id = feed_items.source_id and s.user_id = (select auth.uid())
  ));

-- Moj feed. Brez izbranega vira največ 5 vnosov na vir na dan, da velik portal ne preglasi ostalih.
create function public.feed_list(p_kind text default null, p_source uuid default null,
  p_before timestamptz default null, p_limit int default 40)
returns table (id uuid, source_id uuid, kind text, source text, url text, title text, summary text,
  image text, video_id text, published_at timestamptz)
language sql stable set search_path = public as $$
  select x.id, x.source_id, x.kind, x.source, x.url, x.title, x.summary, x.image, x.video_id, x.published_at
  from (
    select i.*, s.kind, s.title as source,
      row_number() over (partition by i.source_id, i.published_at::date order by i.published_at desc) as rn
    from feed_items i
    join feed_sources s on s.id = i.source_id
    where (p_kind is null or s.kind = p_kind) and (p_source is null or i.source_id = p_source)
  ) x
  where (p_source is not null or x.rn <= 5) and (p_before is null or x.published_at < p_before)
  order by x.published_at desc
  limit least(greatest(p_limit, 1), 200);
$$;
revoke all on function public.feed_list(text, uuid, timestamptz, int) from public, anon;
grant execute on function public.feed_list(text, uuid, timestamptz, int) to authenticated;

-- stikalo Nastavitve → Dodatki
insert into public.hub_settings (key, enabled) values ('feed', true) on conflict (key) do nothing;

-- Izbor virov (preizkušeni januarja 2027)
insert into public.feed_sources (kind, featured, category, title, feed_url) values
  ('article', true, 'Slovenija', 'RTV Slovenija', 'https://img.rtvslo.si/feeds/01.xml'),
  ('article', true, 'Slovenija', '24ur', 'https://www.24ur.com/rss'),
  ('article', true, 'Slovenija', 'Delo', 'https://www.delo.si/rss'),
  ('article', true, 'Slovenija', 'Siol', 'https://siol.net/feeds/latest'),
  ('article', true, 'Slovenija', 'N1 Slovenija', 'https://n1info.si/feed/'),
  ('article', true, 'Slovenija', 'Večer', 'https://vecer.com/feed/allarticles'),
  ('article', true, 'Svet', 'RTV Svet', 'https://img.rtvslo.si/feeds/02.xml'),
  ('article', true, 'Svet', 'BBC World', 'https://feeds.bbci.co.uk/news/world/rss.xml'),
  ('article', true, 'Gospodarstvo', 'RTV Gospodarstvo', 'https://img.rtvslo.si/feeds/04.xml'),
  ('article', true, 'Šport', 'RTV Šport', 'https://img.rtvslo.si/feeds/03.xml'),
  ('article', true, 'Šport', 'BBC Sport', 'https://feeds.bbci.co.uk/sport/rss.xml'),
  ('article', true, 'Šport', 'Motorsport F1', 'https://www.motorsport.com/rss/f1/news/'),
  ('article', true, 'Gore in narava', 'Gore-ljudje', 'https://gore-ljudje.net/feed/'),
  ('article', true, 'Gore in narava', 'ExplorersWeb', 'https://explorersweb.com/feed/'),
  ('article', true, 'Gore in narava', 'Atlas Obscura', 'https://www.atlasobscura.com/feeds/latest'),
  ('article', true, 'Tehnologija in igre', 'Slo-Tech', 'https://static.slo-tech.com/slotech.xml'),
  ('article', true, 'Tehnologija in igre', 'The Verge', 'https://www.theverge.com/rss/index.xml'),
  ('article', true, 'Tehnologija in igre', 'Ars Technica', 'https://feeds.arstechnica.com/arstechnica/index'),
  ('article', true, 'Tehnologija in igre', 'IGN', 'https://feeds.feedburner.com/ign/games-all'),
  ('article', true, 'Znanost', 'RTV Znanost in tehnologija', 'https://img.rtvslo.si/feeds/09.xml'),
  ('article', true, 'Znanost', 'ScienceDaily', 'https://www.sciencedaily.com/rss/top/science.xml'),
  ('article', true, 'Glasba in kultura', 'RTV Kultura', 'https://img.rtvslo.si/feeds/05.xml'),
  ('article', true, 'Glasba in kultura', 'Guitar World', 'https://www.guitarworld.com/feeds.xml'),
  ('article', true, 'Glasba in kultura', 'Pitchfork', 'https://pitchfork.com/feed/feed-news/rss'),
  ('article', true, 'Zabava in humor', 'RTV Zabava in slog', 'https://img.rtvslo.si/feeds/06.xml'),
  ('article', true, 'Zabava in humor', 'xkcd', 'https://xkcd.com/rss.xml'),
  ('article', true, 'Zabava in humor', 'The Onion', 'https://theonion.com/feed/')
on conflict (feed_url) do nothing;

-- YouTube: vsak kanal ima ločen vir za Shorts (UUSH…) in običajne videe (UULF…)
insert into public.feed_sources (kind, featured, category, title, channel_id, feed_url)
select k.kind, true, c.category, c.title, c.channel,
  'https://www.youtube.com/feeds/videos.xml?playlist_id=' || k.prefix || substr(c.channel, 3)
from (values
  ('Šport', 'Formula 1', 'UCB_qr75-ydFVKSF9Dmo6izg'),
  ('Šport', 'NBA', 'UCWJ2lWNubArHWmf3FIHbfcQ'),
  ('Šport', 'UEFA', 'UCyGa1YEx9ST66rYrJTGIKOw'),
  ('Gore in narava', 'Red Bull', 'UCblfuW_4rakIf2h6aqANefA'),
  ('Gore in narava', 'GoPro', 'UCqhnX4jA0A5paNd1v-zEysw'),
  ('Gore in narava', 'National Geographic', 'UCpVm7bg6pXKo1Pr6k5kxG9A'),
  ('Gore in narava', 'BBC Earth', 'UCwmZiChSryoWQCZMIQezgTg'),
  ('Tehnologija in igre', 'Marques Brownlee', 'UCBJycsmduvYEL83R_U4JriQ'),
  ('Tehnologija in igre', 'Fireship', 'UCsBjURrPoezykLs9EqgamOA'),
  ('Znanost', 'Kurzgesagt', 'UCsXVk37bltHxD1rDPwtNM8Q'),
  ('Znanost', 'Veritasium', 'UCHnyfMqiRRG1u-2MsSQLbXA'),
  ('Znanost', 'Mark Rober', 'UCY1kMZp36IQSyNx_9h4mpCg'),
  ('Znanost', 'NASA', 'UCLA_DiR1FfKNvjuUpBHmylQ'),
  ('Znanost', 'TED', 'UCAuUUnT6oDeKwE6v1NGQxug'),
  ('Glasba in kultura', 'JustinGuitar', 'UCBNkm8o5LiEVLxO8w0p2sfQ'),
  ('Glasba in kultura', 'Marty Music', 'UCmnlTWVJysjWPFiZhQ5uudg'),
  ('Zabava in humor', 'Dude Perfect', 'UCRijo3ddMTht_IHyNSNXpNQ'),
  ('Zabava in humor', 'MrBeast', 'UCX6OQ3DkcsbYNE6H8uQQuVA'),
  ('Hrana', 'Gordon Ramsay', 'UCIEv3lZ_tNXHzL3ox-_uUGQ'),
  ('Hrana', 'Joshua Weissman', 'UChBEbMKI1eCcejTtmI32UEw'),
  ('Hrana', 'Pick Up Limes', 'UCq2E1mIwUKMWzCA4liA_XGQ')
) c (category, title, channel)
cross join (values ('shorts', 'UUSH'), ('video', 'UULF')) k (kind, prefix)
on conflict (feed_url) do nothing;
