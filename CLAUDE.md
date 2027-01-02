# Bitneverse (hub)

Domača stran s karticami vseh aplikacij, prijavo in osebno nadzorno ploščo, plus funkcije, ki
živijo samo tu: Šeri (pošiljanje datotek), klepet, Feed, Pub Crawl Counter (nad klepetom; koda, tabele in povezava `?pivo` še z imenom beer), igre, Prdoplav. Vanilla JS, brez builda in
brez odvisnosti. Podrobnosti (struktura, Šeri, R2, prva nastavitev) so v `README.md`.

## Imena

- Prikazno ime je **Bitneverse** (prej TomStudios). Repozitorij `zig4to/TomsStudios`, URL
  `https://zig4to.github.io/TomsStudios/`, manifest `id` `prtomsetu-hub` in ključi `ptomsetu-*`
  v `localStorage` namenoma ostajajo stari: sprememba bi pokvarila nameščeno PWA in shranjene
  nastavitve.
- Mapa je `Bitneverse`, repozitorij pa `TomsStudios`.

## Zagon in deploy

- `npm run dev` (= `node server.js`) na portu **5175**. Ni builda, ni `node_modules`.
- Deploy: GitHub Pages iz `main` (push = objava).

## Pravila

- **Service worker**: ob vsaki spremembi datotek lupine povečaj `VERZIJA` v `sw.js` (`"vN"`).
- **Nova aplikacija v hubu**: dodaj vnos v `apps-registry.js` (id, title, subtitle, url, accent,
  accent2, inline SVG ikona), z istimi barvami in ikono kot aplikacija sama. Isto aplikacijo
  registriraj še v Iskri (`APPS` v `Iskra/script.js`).
- **Supabase**: skupni projekt `abjnxhfxjolwwxlckkje`. SQL je v `supabase/NNN_*.sql` (oštevilčen,
  nova datoteka = naslednja številka); uporabi ga prek Supabase MCP. Edge Function `r2` je v
  `supabase/functions/r2`.
- Registracija je samo na povabilo (`allowed_emails`, `invite_codes`, sprožilec
  `check_allowed_email`). Vidnost aplikacij po uporabnikih: `app_access` (ureja `admin.html`).
- `blocked_users` ima RLS brez pravil, zato `not exists (select … from blocked_users)` v
  pravilu RLS nikoli ne blokira: vedno uporabi `hub_is_blocked()`.
- Datoteke Šerija in klepeta so v Cloudflare R2 (ne v Supabase Storage), prek podpisanih URL-jev
  iz funkcije `r2`.
- Kartice so `<a href>` **brez** `target="_blank"`, da Android odpre nameščeno aplikacijo.
- **Dodatki** (Nastavitve → Dodatki, samo admin): stikala za funkcije na domači strani, ki veljajo za
  **vse** uporabnike. Stanje je v `hub_settings` (`020_hub_settings.sql`; piše samo admin, RLS).
  Nova funkcija: vrstica v `hub_settings`, gumb v `index.html`, `HUB_ADDONS.register()` (`addons.js`).
- **Feed** (`feed.html`, kartica `feed-card.js`, `021_feed.sql`): vsak si izbere vire (YouTube Shorts/videi,
  RSS). Vire bere Edge Function `feed` ob odprtju, brez crona; `feed-search` išče nove vire v imeniku Feedly in
  (po 1 s premora, ~100 iskanj/dan za vse) prek YouTube Data API: skrivnost `YOUTUBE_API_KEY` v Supabase; z istim ključem `feed-comments` bere komentarje, `feed-suggest` pa priporoča sorodne kanale in strani s članki (Feedly po temah; pri več hkratnih iskanjih vrne 429). `feed-explore` (gumb »Pokaži tudi naključno« v Vse) bere njihove zadnje videe iz javnih RSS, brez ključa. Izbor za vse je
  v `feed_sources` (`featured`). Reddit RSS brez prijave ne deluje (404/429); strani, ki bralnik zavrnejo, ne obhajaj.
- **Push obvestila**: `push.js` (Nastavitve → Obvestila o dogodkih) naroči SW huba z istim VAPID
  javnim ključem kot masCajt in zapiše vrstico v `hub_push_subscriptions` (`016_push.sql`). Pošilja
  jih Edge Function `notify-event` iz repozitorija masCajt; `sw.js` jih samo prikaže. "Osveži vse"
  odregistrira vse SW in s tem ukine naročnine, zato jih `push.js` ob naslednjem odprtju obnovi
  (zastavica `ptomsetu-push` v `localStorage`).
