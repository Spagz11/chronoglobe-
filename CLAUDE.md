# Chronoglobe — interactive historical world map

## What this is
A Google-Earth-style globe with a timeline. The user picks any date (day, month or year steps; 1/5/10/50-year jumps)
and sees the nations, borders, capitals and flags of that moment. The owner is a beginner at coding: explain
what you are doing in plain language, keep steps small, and show them how to preview changes.

## Current state (at the repository root)
- `index.html` — page structure only (icons as an inline SVG sprite, panels, welcome/sources templates).
  `css/app.css` — all styles (light/dark tokens, glass panels, phone bottom sheet). `js/app.js` — the whole map app.
  `sw.js` + `manifest.webmanifest` + `icons/` — installable app (bump `VERSION` in sw.js
  whenever app files change, or returning visitors may see the previous version once).
- Map: MapLibre GL 5.24 (`vendor/`) globe or flat Mercator; Esri World Imagery satellite tiles (no key; attribution in
  the Sources page); 3D terrain + hillshade from AWS Terrain Tiles (Terrarium encoding, open data, CORS *).
  Borders/fills are GeoJSON layers in two sets (A/B) that cross-fade on date changes (never morphed); borders have a
  thin dark edge (`case` layer) and widths that grow with zoom.
- Two levels of border detail: `data/c*.json` (overview) and `data/hi/c*.json` (detailed: less simplification,
  0.001° grid), same records in the same order. The app switches at zoom 4.3 (`DETAIL_ZOOM`) and shows the overview
  first while a detailed chunk loads. `index.json` `q` gives each level's grid ([200, 1000] per degree).
- Empire members: a names row's memberOf lists every container (`'a;b'`). Each member is coloured by its largest
  container active at that date (e.g. the Holy Roman Empire), with its own borders as thinner lines; colonies take
  their ruler's colour. Only memberships recorded in the data are used (Cliopatria lumps the small HRE states into
  "Holy Roman Empire Minor States"; their individual borders are not in the source).
  Names, capitals, flag icons, war and battle markers are drawn on a canvas (`#ov`) above the map via `map.project`,
  hidden when behind the globe (`map.transform.isLocationOccluded`). `window.cgMap` exposes the map for debugging.
- Info cards: facts list + live Wikipedia summary/picture (en.wikipedia REST `page/summary`, cached per session,
  CC BY-SA credit shown). Nation title = Cliopatria's Wikipedia field or the name; wars/battles use their enwiki title.
- Search covers nations, wars and battles. Share button / URL hash: `#d=YYYY-MM-DD&v=lon,lat,zoom,bearing,pitch`
  plus optional `b=atlas`, `t=1` (terrain), `p=flat`; the old `#year-1914` form still works.
- Wars: `data/wars.json` from `build/wars.py`. Row: `[name, qid, kind, fromKey, toKey, endKnown, places[[lon,lat,name]],
  placeKind('c'|'l'|''), enwikiTitle, participants[]]`. One marker per recorded place; no place = list only.
- Battles: `data/battles.json` from `build/battles.py` (battle/siege/naval battle with coordinates and a date at least
  to the year). Row: `[name, qid, kind(b|s|n), fromKey, toKey, lon, lat, warQid, enwikiTitle, yearOnly]`. Shown for the
  12 months up to the current date (older = fainter); war cards list their battles (via P361 "part of").
- Wikidata capitals/flags: saved snapshot `data/wikidata.json` + flag sprite `data/flags-wd.png/.json` from
  `build/wikidata.py` (no live queries from visitors). Rules:
  - Dates coarser than a year are ignored (marked vague). Entity-JSON years are historical (-0044 = 44 BCE).
  - A statement with only a start ends the day before the next statement starts (or at the polity's record end).
  - Capital with no dates at all: shown only if it is the polity's single P36 statement; dashed ring + "no dates".
  - Flags: only dated ones are used (and only if their image is in the sprite). Undated flags: the card says so.
  - Used only where CShapes/peacesciencer give no capital or flag. Toggle in the Layers panel.
- `data/c*.json`, `data/hi/c*.json` — border records split into time chunks. Each record: `{i: nameIndex, f: fromKey,
  t: toKey, g: geometry, o?: ownerNameIndex, st?: status, fl?: flagCode, a: area (sr), l: label point [lon,lat]
  (pole of inaccessibility), la: largest polygon's area, b: bounds}`. Dates are integer keys `year*512 + month*32 + day`.
  Geometry is a MultiPolygon of delta-encoded integer rings (divide by the level's grid: 200 or 1000).
- `data/index.json` — `{chunks: [[fromYear, toYear, file]], names: [[name, kind(p/c/r), memberOf, wiki, wikidata, fromKey, toKey, source]]}`.
- `data/capitals.json` — `[capital, lon, lat, stateName, fromKey, toKey, isDependency]`.
- `data/flags.png` + `flags.json` — sprite sheet of flags (code → [x, y, w, h]).
- `data/land.json` — Natural Earth 50m land (atlas base). `earth.jpg` (NASA Blue Marble) is no longer used by the page.

Preview locally: run `python3 -m http.server 8000` in the repository root, then open http://localhost:8000.
Publishing: the owner allows Claude to open and merge a pull request into `main` after each update (GitHub Pages deploys `main`).
Live site (once GitHub Pages is on, deploying `main` from the root): https://spagz11.github.io/chronoglobe-/

## How the data was built (`build/`)
`build4.js` rebuilds all border chunks (both levels), `index.json` and `capitals.json`:
`node --max-old-space-size=12000 build/build4.js <downloadsDir> <repoDir>` (the file's header lists what
`<downloadsDir>` must hold; all sources download from raw.githubusercontent.com). Then run `python3 build/fix_flags.py`.
`eras.js` holds period-correct names and flag date ranges; `rda.py` converts the peacesciencer .rda files to JSON;
`sprite.js` renders the flag sheet; `build3.js` is the older single-level build (kept for reference).
- Before 3400 BCE: Historical Basemaps — github.com/aourednik/historical-basemaps (GPL-3.0), approximate cultural regions.
- 3400 BCE–1885: Cliopatria — github.com/Seshat-Global-History-Databank/cliopatria (CC BY 4.0), yearly resolution.
- 1886–2019: CShapes 2.0 — github.com/cran/cshapes (`inst/extdata/cshapes_2_gw.topojson.xz`), exact start/end days,
  capitals, colony status and owner. 2020–2024 currently repeats the 2019 borders.
- Capitals 1816–1885: peacesciencer (github.com/svmiller/peacesciencer, `data/gw_capitals.rda`, `gw_states.rda`).
- Flags: github.com/kent1D/svg-flags (public domain, from Wikimedia Commons). Satellite imagery: Esri World Imagery. Map library: MapLibre GL JS (BSD-3).
- Wars, battles, capitals/flags snapshot: Wikidata (CC0), via build/wars.py, build/battles.py, build/wikidata.py.
  Wars: (query service for names/places/participants, wbgetentities API for dates;
  answers cached in build/.wikidata-cache/, which is git-ignored). Flag start limits: build/fix_flags.py.
Keep the attribution footer in index.html in step with the sources used.

## Rules from the owner
- Use only real, sourced data. Never invent or interpolate borders between dates; if data is missing, say so in the UI.
- Show period-correct names and flags (a flag appears only while that design was actually in use).
- Keep it as easy to use as Google Maps / Google Earth, on phones as well as desktop.

## Suggested next steps (agree the order with the owner)
1. DONE: GitHub repo Spagz11/chronoglobe-, GitHub Pages from `main` root.
2. DONE: MapLibre globe + Esri World Imagery + 3D terrain. Still worth checking
   Esri's terms for heavy/commercial use (an ArcGIS location-services key may then be required).
3. DONE: Wikidata capitals, flags, founded/ended dates, saved into `data/` (rerun build/wikidata.py to refresh).
4. DONE: two levels of detail. Next: vector tiles; clipping coastlines to a detailed coastline (Cliopatria's own
   coastlines are coarse, so the detailed level helps most from 1886 on, where CShapes is used).
5. Optional layers: cities, battles, trade routes — only from documented datasets.
