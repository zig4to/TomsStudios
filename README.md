# Bitneverse

> Prej TomStudios. Repozitorij in naslov ostajata `TomsStudios` (`https://zig4to.github.io/TomsStudios/`).

Domača stran (hub) s povezavami do vseh mojih aplikacij. Prijava in osebna
nadzorna plošča tečeta prek [Supabase](https://supabase.com).

## Zagon

Odpri `index.html` v brskalniku, ali `npm run dev` za lokalni strežnik. Ni
build koraka. Pred prvim zagonom uredi `supabase-config.js` (glej spodaj).

## Struktura

| Datoteka                    | Vsebina                                              |
|------------------------------|------------------------------------------------------|
| `index.html`                 | Naslov, prijava/registracija, mreža kartic, noga     |
| `styles.css`                 | Barvni sistem (svetla/temna tema), kartice, prijava  |
| `app.js`                     | Tema, nastavitve, namestitev, service worker         |
| `auth.js`                    | Prijava, registracija, odjava, preverjanje seje      |
| `apps-registry.js`           | Seznam vseh aplikacij (ikona, naslov, povezava, ...) |
| `dashboard.js`               | Osebna nadzorna plošča: mesta, izbirnik, razvrščanje |
| `supabase-config.js`         | Project URL in anon key za Supabase                  |
| `supabase/*.sql`             | SQL za tabele in RLS politike (zaženi enkrat)        |
| `docs/sso-integration-recipe.md` | Recept za povezavo pod-aplikacij s prijavo        |
| `manifest.json`              | Podatki za namestitev (ime, ikone, barve)            |
| `sw.js`                      | Service worker — namestljivost in delovanje offline  |
| `icons/`                     | Generirane PNG ikone                                 |
| `tools/generate-icons.js`    | Generator ikon (`npm run icons`)                     |
| `server.js`                  | Mini dev strežnik brez odvisnosti                    |

## Prijava in nadzorna plošča (Supabase)

Hub zahteva prijavo. Vsak uporabnik ob prvi prijavi dobi 6 praznih mest, ki
si jih sam zapolni prek "+" → izbirnik aplikacij. Razpored se shrani nanj
osebno v Supabase, ne v `localStorage`.

**Prva nastavitev:**

1. V Supabase nadzorni plošči (Project Settings → API) skopiraj **Project
   URL** in **anon/public key**, vpiši ju v `supabase-config.js`.
2. V Supabase SQL editorju po vrsti zaženi `supabase/001_allowed_emails.sql`
   in `supabase/002_user_dashboard_slots.sql`.
3. Registracija je namenoma omejena na povabljene. Dve možnosti (zaženi še
   `supabase/004_invite_codes.sql`):
   - **enkratna povezava z vabilom** `https://zig4to.github.io/TomsStudios/?vabilo=<koda>`
     (deluje tudi na Dogodkih) — velja za eno registracijo, nato je porabljena.
     Kode živijo samo v bazi, ne v tem (javnem) repozitoriju. Nova povezava:
     ```sql
     select public.new_invite('komu');
     ```
   - **posamezen e-poštni naslov** v `allowed_emails`:
     ```sql
     insert into public.allowed_emails (email) values ('ime@example.com');
     ```
4. Po želji v Authentication → Providers → Email izklopi "Confirm email" za
   takojšnjo prijavo brez potrditvenega sporočila (ali pusti vklopljeno).

Ko boš kasneje povezoval posamezno aplikacijo (Piši, Dogodki, ...) z isto
prijavo, sledi `docs/sso-integration-recipe.md` — tam je razloženo, katere
aplikacije dobijo prijavo samodejno (si že delijo izvor s hubom na GitHub
Pages) in katere potrebujejo dodaten korak (tiste na Vercelu), ter obvezen
vzorec `user_id` + RLS za lastne tabele vsake aplikacije.

## Šeri — pošiljanje datotek

Gumb **Šeri** (letalce v glavi, ob avatarju) odpre `seri.html`: zgoraj izbereš
prejemnika (prvi je „Jaz“ za prenos na svojo drugo napravo), tapneš velik „+“
in izbereš datoteko. Nalaganje se začne takoj, v izvirni kvaliteti in formatu
(vsi formati, **do 2 GB**). Kartico datoteke povlečeš gor (ali „Pošlji“) →
prejemnik jo v živo vidi na vrhu plošče pod glavo (`inbox.js`, Supabase
Realtime) in jo prenese z izvirnim imenom.

- Baza: `supabase/007_seri.sql` — RPC `seri_users()`, tabela `seri_transfers`,
  zasebni bucket `seri` (ključi `<sender_id>/<uuid>`, izvirno ime je v tabeli).
- Hramba **24 ur**: po poteku datoteke ni več mogoče prenesti (preveri Edge
  Function `r2`); potekle vrstice leno pobriše odjemalec (`seri-common.js` →
  `cleanup`), datoteke pa R2 samo (lifecycle `seri/` po 2 dneh).

## Datoteke v Cloudflare R2 (Šeri in klepet)

Datoteke (do **2 GB**) so v Cloudflare R2, ne v Supabase Storage (ta ima na
brezplačnem paketu mejo 50 MB). Brskalnik nalaga in prenaša **neposredno v/iz
R2** prek podpisanih URL-jev; izda jih Supabase Edge Function `R2`
(koda v `supabase/functions/r2`), ki preveri pravice (z uporabnikovo prijavo, zato veljajo
RLS politike na `seri_transfers` / `chat_messages`).

- Ključ v R2: `<seri|chat>/<sender_id>/<uuid>`; bucket `hub-datoteke` s CORS
  (GET, PUT) in lifecycle pravili `seri/` → 2 dni, `chat/` → 31 dni.
- Skrivnosti funkcije: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`,
  `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`.
- `supabase/011_r2_files.sql`: stolpec `r2` (nove datoteke) in meja 2 GB. Stare
  vrstice (`r2 = false`) se še berejo iz Supabase Storage, dokler ne potečejo.
- Skupni prostor v R2 je omejen na **10 GB** (brezplačni obseg): funkcija vsako
  datoteko zapiše v `r2_objects` (`supabase/012_r2_quota.sql`) in zavrne nalaganje
  ali kopijo, ki bi mejo presegla. Datoteka šteje v porabo, dokler je R2 ne pobriše
  (Šeri 3 dni, klepet 32 dni, z dnem rezerve) ali dokler je kdo ne izbriše.
- Med nalaganjem zaslon ostane prižgan (Wake Lock), zgoraj je opozorilo, naj
  aplikacije ne zapiraš; zapiranje strani brskalnik še enkrat potrdi.

### Deljena povezava (za nekoga brez računa)

Med prejemniki v Šeriju je krog **Povezava**. Ko ga izbereš, se po nalaganju
ustvari povezava `deli.html?t=<žeton>` (gumba Kopiraj in Deli), ki velja **24 ur**.
Javna stran `deli.html` / `deli.js` (brez prijave) pokaže datoteke s predogledom
in gumbi Prenesi / Prenesi vse; seznam in podpisane URL-je da Edge Function `R2`
(dejanje `share_get`). Baza: `supabase/013_seri_shares.sql` (`seri_shares` z
naključnim žetonom, `seri_share_files`); anon do tabel nima dostopa.

### Povezava za prejem (nekdo brez računa pošlje tebi)

Pod velikim „+“ v Šeriju je gumb **Prejmi datoteke prek povezave**. Ustvari
povezavo `posli.html?t=<žeton>`, ki velja **7 dni** in jo lahko uporabiš večkrat.
Datoteke prejmeš vedno ti; če imaš ob ustvarjanju izbrane še druge osebe, so na
povezavi ponujene tudi te (gost jih lahko odznači). Gost vpiše neobvezno ime,
izbere datoteke (do 2 GB, do 50 naenkrat), nalagajo se takoj, „Pošlji“ jih pošlje.
Prejemniki jih dobijo v Šeriju kot običajne prenose (24 ur) z oznako „… prek povezave“.

Javna stran `posli.html` / `posli.js` gre prek Edge Function `R2` (dejanja
`req_get`, `req_upload`, `req_send`, `req_remove`; service role). Datoteke so v
mapi lastnika povezave (`seri/<owner_id>/<uuid>`) in štejejo v skupni prostor.
Baza: `supabase/014_seri_requests.sql` (`seri_requests`, `seri_request_files`,
stolpca `guest` in `guest_name` v `seri_transfers`).

V oknu povezave je stikalo **Dovoli izbiro vseh uporabnikov** (privzeto izklopljeno,
`supabase/015_seri_requests_allow_all.sql`, stolpec `allow_all`). Vklopljeno: gost
vidi imena vseh (neblokiranih) uporabnikov in lahko pošlje komurkoli (največ 30
naenkrat); privzeto izbrani ostanejo ti in tvoji izbrani, ostale najde z iskanjem.

## Klepet — skupna soba

Mini klepet na vrhu plošče (zadnja sporočila, hiter odgovor, razširitev čez cel zaslon; naslov „Klepet“) odpre
`chat.html`: ena skupna soba za vse uporabnike huba, v živo (Supabase Realtime).

- Sporočila ostanejo za vedno; priponke (datoteke, slike iz galerije, prilepljene
  slike, do 2 GB) so dostopne **30 dni**, nato jih R2 pobriše samo (lifecycle `chat/` po 31 dneh).
- Odzivi z emoji (dolg pritisk na telefonu, gumb/desni klik na računalniku),
  „… tipka“ (broadcast), kdo je na spletu (presence), brisanje svojih sporočil.
- Baza: `supabase/008_chat.sql` — `chat_messages`, `chat_reactions`,
  `chat_reads` (značka in mini klepet na plošči, `chat-mini.js`), bucket `chat`, pomočnik
  `hub_is_blocked()` (popravi tudi preverjanje blokade v Šeriju).

## Namestitev na telefon

Stran je PWA. Na **Androidu (Chrome)** odpri objavljeno povezavo → **Nastavitve → Namesti
aplikacijo**, ali meni ⋮ → *Namesti aplikacijo*. Na **iPhonu (Safari)**: Deli → *Dodaj na
začetni zaslon*.

Pogoj je HTTPS — deluje na GitHub Pages, lokalno pa le prek `http://localhost`.
Ikono spremeniš v `tools/generate-icons.js` in zaženi `npm run icons`.

> Po vsaki spremembi datotek povečaj `VERZIJA` v `sw.js`, sicer nameščene naprave
> še nekaj časa vidijo staro različico iz predpomnilnika.

## Dodajanje nove aplikacije

Nove aplikacije se ne dodajajo več neposredno v `index.html`, temveč kot nov
zapis v `apps-registry.js`:

```js
{
  id: "nova-app",
  title: "Ime",
  subtitle: "Kratek opis",
  url: "POVEZAVA",
  accent: "#ec4899",
  accent2: "#f97316",
  icon: '<svg ...>...</svg>' // Lucide slog, prilepiš neposredno
}
```

`accent`/`accent2` določata barvni preliv ikone in sij ob hoverju. Ikone so v
slogu [Lucide](https://lucide.dev). Aplikacija se pojavi v izbirniku "+" na
nadzorni plošči — vsak uporabnik si jo sam doda na svoje mesto.

Če aplikacija dobi lastno prijavo prek Supabase, glej
`docs/sso-integration-recipe.md` za povezavo s prijavo v hubu.

## Objava na GitHub Pages

```bash
git init && git add . && git commit -m "Hub Bitneverse"
git branch -M main
git remote add origin https://github.com/zig4to/<ime-repota>.git
git push -u origin main
```

Nato v nastavitvah repota: **Settings → Pages → Deploy from branch → main / root**.
