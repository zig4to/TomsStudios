/* Bitneverse — seznam vseh aplikacij.
   Vsaka aplikacija je en zapis: id (ujema se z app_id v Supabase), naslov,
   podnaslov, povezava, barvni preliv ikone in SVG ikona (v slogu Lucide).
   Ko dodajaš novo aplikacijo, ji tu dodaj zapis — v index.html se ne dotikaš
   ničesar, kartica se izriše samodejno prek dashboard.js.
   adminOnly: true = vidna samo adminu (ni v izbirniku ne v admin.html).
   noToken: true = povezavi se ne doda Supabase seja (za aplikacije, ki je ne
   rabijo ali tečejo prek http v lokalnem omrežju). */
(function () {
  "use strict";

  window.PTOMSETU_APPS = [
    {
      id: "mascajt",
      title: "Dogodki",
      subtitle: "Koledar in termini",
      url: "https://zig4to.github.io/masCajt/",
      accent: "#6366f1",
      accent2: "#a855f7",
      icon:
        // Poln koledar z izrezanima črtama — enako kot ikona aplikacije masCajt
        // (polna kot Komadi, da se kartica ujema z nameščeno aplikacijo).
        '<svg viewBox="56 50 400 400" fill="currentColor">' +
        '<defs><mask id="mascajt-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">' +
        '<rect width="512" height="512" fill="#fff"/><g fill="#000">' +
        '<rect x="170" y="100" width="52" height="98" rx="26"/><rect x="290" y="100" width="52" height="98" rx="26"/>' +
        '<rect x="128" y="214" width="256" height="16"/>' +
        '<rect x="176" y="268" width="70" height="24" rx="12"/><rect x="176" y="320" width="130" height="24" rx="12"/>' +
        '</g></mask></defs>' +
        '<g transform="translate(256 256) scale(1.1) translate(-256 -251)">' +
        '<rect x="128" y="150" width="256" height="240" rx="44" mask="url(#mascajt-cut)"/>' +
        '<rect x="182" y="112" width="28" height="74" rx="14"/><rect x="302" y="112" width="28" height="74" rx="14"/>' +
        '</g>' +
        "</svg>"
    },
    {
      id: "pisi",
      title: "Piši",
      subtitle: "Beležke in zapiski",
      url: "https://pisi-omega.vercel.app/",
      accent: "#6366f1",
      accent2: "#3b82f6",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M2 6h4M2 10h4M2 14h4M2 18h4"/><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M16 2v20"/>' +
        "</svg>"
    },
    {
      id: "checkliste",
      title: "Checkliste",
      subtitle: "Opravila po korakih",
      url: "https://zig4to.github.io/Checkliste/",
      accent: "#10b981",
      accent2: "#22d3ee",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M9 3.5h6A1.5 1.5 0 0 1 16.5 5v.5H18a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-12a2 2 0 0 1 2-2h1.5V5A1.5 1.5 0 0 1 9 3.5Z"/>' +
        '<path d="m8.5 12.5 2 2 4-4.5"/><path d="M8.5 18h7"/>' +
        "</svg>"
    },
    {
      id: "racuni",
      title: "Računi",
      subtitle: "Izdaja in pregled",
      url: "https://zig4to.github.io/Racuni/",
      accent: "#f59e0b",
      accent2: "#fb7185",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M6 2.5h12v19l-2.5-1.6L13 21.5l-2.5-1.6L8 21.5l-2-1.6Z"/><path d="M9.5 8h5M9.5 12h5M9.5 16h3"/>' +
        "</svg>"
    },
    {
      id: "komadi",
      title: "Komadi",
      subtitle: "Priljubljene skladbe",
      url: "https://zig4to.github.io/Komadi/",
      accent: "#e11d48",
      accent2: "#9333ea",
      icon:
        // Polna trzalica z izrezano strelo — enako kot ikona aplikacije Komadi
        // (izjema od črtnih ikon, da se kartica ujema z nameščeno aplikacijo).
        '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none">' +
        '<path fill-rule="evenodd" transform="translate(12 12) scale(1.21) translate(-12 -12)" d="M12 3c7.15 0 9.49 3.46 8.13 7.64C18.78 14.84 15.08 19.02 12 21C8.92 19.02 5.22 14.84 3.87 10.64C2.51 6.46 4.85 3 12 3z' +
        'M12.38 7 8.58 11.56H12l-.38 3.04 3.8-4.56H12z"/>' +
        "</svg>"
    },
    {
      id: "iskra",
      title: "Iskra",
      subtitle: "Ideje in izboljšave",
      url: "https://zig4to.github.io/Iskra/",
      accent: "#f59e0b",
      accent2: "#ef4444",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>' +
        "</svg>"
    },
    {
      id: "zdrav",
      title: "Zdrav",
      subtitle: "Zdravi obroki",
      url: "https://zig4to.github.io/Zdrav/",
      accent: "#22c55e",
      accent2: "#16a34a",
      icon:
        '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor">' +
        '<circle cx="12" cy="9.8" r="4"/><circle cx="12" cy="15.3" r="7"/>' +
        '<path d="M12 5.8 L12 3.2" stroke-width="1.4" stroke-linecap="round"/>' +
        '<path d="M12 4.1 Q14.2 2.4 15.7 3 Q14.8 5.3 12 4.1 Z" stroke="none"/>' +
        "</svg>"
    },
    {
      id: "kam",
      title: "Kam",
      subtitle: "Naključna pohodna točka",
      url: "https://zig4to.github.io/Kam/",
      accent: "#38bdf8",
      accent2: "#0f766e",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4 17.5 L9 8 L12 12 L15 6 L20 17.5 Z"/><path d="M8.16 9.6 L9 8 L10.2 9.6 M14.2 7.6 L15 6 L15.7 7.6"/>' +
        "</svg>"
    },
    {
      id: "posel",
      title: "Posel",
      subtitle: "Stranke in koledar",
      url: "https://posel-six.vercel.app/",
      accent: "#93a2c6",
      accent2: "#282c47",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="3.6" y="8.4" width="16.8" height="11.6" rx="3.4"/><path d="M9.4 8.4V7a2.4 2.4 0 0 1 2.4-2.4h0.4a2.4 2.4 0 0 1 2.4 2.4v1.4"/>' +
        "</svg>"
    },
    {
      id: "viharnik",
      title: "Viharnik",
      subtitle: "Gorska vremenska napoved",
      url: "https://viharnik.vercel.app/",
      accent: "#6d5cf5",
      accent2: "#facc15",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M19 16.9A5 5 0 0 0 18 7h-1.26a8 8 0 1 0-11.62 9"/><path d="M13 11 9 17h6l-4 6"/>' +
        "</svg>"
    },
    {
      id: "vzlet",
      title: "Vzlet",
      subtitle: "Dnevni cilji in fokus",
      url: "https://vzlet-ruddy.vercel.app/",
      accent: "#6366f1",
      accent2: "#3b82f6",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/>' +
        '<path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>' +
        '<path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>' +
        "</svg>"
    },
    {
      id: "koledar",
      title: "Koledar",
      subtitle: "Osebni dogodki in opravila",
      url: "https://koledar-orpin.vercel.app/",
      accent: "#06b6d4",
      accent2: "#1d4ed8",
      icon:
        // Poln koledar z izrezano kljukico — enako kot ikona aplikacije Koledar.
        '<svg viewBox="3 2.5 18 18" fill="currentColor">' +
        '<defs><mask id="koledar-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">' +
        '<rect width="24" height="24" fill="#fff"/><g fill="none" stroke="#000">' +
        '<path d="M5.5 9.6h13" stroke-width="1"/>' +
        '<path d="m9.2 14.2 2 2 3.8-3.8" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</g></mask></defs>" +
        '<g mask="url(#koledar-cut)"><rect x="5.5" y="6" width="13" height="13" rx="2.8"/>' +
        '<path d="M9 4.8v2.4M15 4.8v2.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></g>' +
        "</svg>"
    },
    {
      id: "cekar",
      title: "Cekar",
      subtitle: "Skupni nakupovalni seznami",
      url: "https://cekar.vercel.app/",
      accent: "#16a34a",
      accent2: "#0d9488",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="m15 11-1 9"/><path d="m19 11-4-7"/><path d="M2 11h20"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/><path d="M4.5 15.5h15"/><path d="m5 11 4-7"/><path d="m9 11 1 9"/>' +
        "</svg>"
    },
    {
      id: "kvit",
      title: "Kvit",
      subtitle: "Obračun mesečnih stroškov",
      url: "https://kvit-pearl.vercel.app/",
      accent: "#f43f5e",
      accent2: "#8b5cf6",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="m11 17 2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4"/><path d="m21 3 1 11h-2"/><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3"/><path d="M3 4h8"/>' +
        "</svg>"
    },
    {
      id: "bingo",
      title: "Bingo",
      subtitle: "Letni cilji in dogodivščine",
      url: "https://bingo-zig4to.vercel.app/",
      accent: "#f97316",
      accent2: "#dc2626",
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>' +
        "</svg>"
    },
    {
      id: "klodi",
      title: "Klodi",
      subtitle: "Claude Code v oblaku",
      url: "https://klodi-ruby.vercel.app/",
      accent: "#0ea5e9",
      accent2: "#6366f1",
      icon:
        // Poln bel oblak — enako kot ikona aplikacije Klodi.
        '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none">' +
        '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>' +
        "</svg>"
    },
    {
      id: "kviz",
      title: "Garaža kviz",
      subtitle: "Pub kviz v ekipah",
      url: "https://pubkviz.vercel.app/",
      accent: "#06b6d4",
      accent2: "#7c3aed",
      icon:
        // Garaža (streha + vrata) z vprašajem — enako kot ikona aplikacije Kviz.
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M2 21V9.5L12 3l10 6.5V21"/><path d="M6 21V10.5h12V21"/>' +
        '<path d="M10.25 14.69a1.8 1.8 0 0 1 3.5.6c0 1.2-1.8 1.8-1.8 1.8"/><path d="M12 19.5h.01"/>' +
        "</svg>"
    },
    {
      id: "prdoplav",
      title: "Prdoplav",
      subtitle: "Splav na prdce · telefoni kot kontrolerji",
      // stran je v tem repoju (isti izvor → ista prijava), žeton v povezavi ni potreben
      url: "prdoplav.html",
      noToken: true,
      accent: "#84cc16",
      accent2: "#0284c7",
      icon:
        // Okrogel splav od zgoraj in oblaček plina.
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="10" cy="14" r="7"/><path d="M5.5 11.5h9M5.5 16.5h9"/>' +
        '<path d="M16 6.5a2.5 2.5 0 0 1 4.5-1.5A2 2 0 1 1 20 9h-3.5a1.25 1.25 0 0 1-.5-2.5Z"/>' +
        "</svg>"
    },
    {
      id: "hisko",
      title: "Hiško",
      subtitle: "Povpraševanja za hišnega mojstra",
      url: "https://hisko.vercel.app/admin",
      accent: "#a78bfa",
      accent2: "#f472b6",
      // samo admin; Hiško ima svojo Supabase bazo, zato brez žetona huba
      adminOnly: true,
      noToken: true,
      icon:
        // Polna hiška z izrezano kljukico — enako kot ikona aplikacije Hiško.
        '<svg viewBox="3 3 18 18" fill="currentColor">' +
        '<defs><mask id="hisko-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">' +
        '<rect width="24" height="24" fill="#fff"/>' +
        '<path d="M9.2 14.3l2 2 3.75-3.95" fill="none" stroke="#000" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>' +
        "</mask></defs>" +
        '<path d="M12 5.8 18.2 11v7.2H5.8V11z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" mask="url(#hisko-cut)"/>' +
        "</svg>"
    },
    {
      id: "zaganjalnik",
      title: "Zaganjalnik",
      subtitle: "DevHost na domačem PC",
      url: "https://192.168.1.200:8443/",
      // računalnik ima v vsakem omrežju svoj naslov (doma kabel, Kaktus, hotspot, pri Tini);
      // kartica ob nalaganju poišče dosegljivega, sicer ostane url
      urls: [
        "https://192.168.1.200:8443/",
        "https://192.168.2.200:8443/",
        "https://10.18.161.200:8443/",
        "https://192.168.64.200:8443/"
      ],
      accent: "#10b981",
      accent2: "#0f172a",
      adminOnly: true,
      noToken: true,
      icon:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m7 11 2-2-2-2M11 13h4"/>' +
        "</svg>"
    }
  ];

  /* Izpostavljene nove aplikacije: velik razdelek „Novo“ na vrhu plošče in
     značka NOVO na kartici. Prikaže se samo aplikacije, do katerih ima
     uporabnik dostop. Ko uporabnik razdelek zapre (×), se zapomni `key` —
     za naslednjo objavo spremeni key, da se razdelek spet pokaže. */
  window.PTOMSETU_FEATURED = {
    key: "2026-11-bingo-cekar",
    // Izpostavljeno 2 tedna od objave; po tem datumu (vključno) se razdelek
    // in značke NOVO ne prikazujejo več.
    until: "2026-11-22",
    title: "Novo v Bitneverse",
    apps: [
      { id: "bingo", text: "Letni bingo ciljev in števec — npr. 2000 km na kolesu, 50× plezanja. Kljukaj in odštevaj skozi leto." },
      { id: "cekar", text: "Skupni nakupovalni seznami po trgovinah — dodaš izdelek, ostali ga vidijo takoj." }
    ]
  };
})();
