# Chronoglobe — interactive historical world map

## What this is
A Google-Earth-style globe with a timeline. The user picks any date (day, month or year steps; 1/5/10/50-year jumps)
and sees the nations, borders, capitals and flags of that moment. The owner is a beginner at coding: explain
what you are doing in plain language, keep steps small, and show them how to preview changes.

## Current state (working prototype, at the repository root)
- `index.html` — the whole app. MapLibre GL 5.24 (`vendor/`, from npm) draws a real 3D globe (or flat Mercator)
  with Esri World Imagery satellite tiles (zoom to ~19, no API key; attribution required and shown in the footer).
  Borders/fills/flag patterns are MapLibre layers fed from a GeoJSON source that is replaced on every date change.
  Names and capitals are drawn on a transparent canvas (`#ov`) above the map using `map.project`, hidden when behind
  the globe (`map.transform.isLocationOccluded`). d3 v7 (`vendor/`) is still used for spherical maths.
  Features: globe/flat views, satellite/atlas base, fill by colour or borders only, capitals with small flag icons
  above them (above the name when no capital is known; colonies' ruler flags only when zoomed in), search, info cards,
  timeline with day/month/year stepping and playback, wars layer. `window.cgMap` exposes the map for debugging.
- Border changes cross-fade: two identical layer sets (A/B sources `natA`/`natB`); a new date fills the hidden set,
  which fades in while the old one fades out. Shapes are never interpolated or morphed (owner rule below).
- Wars: `data/wars.json` from `build/wars.py` (Wikidata instances of war Q198 + subclasses). Each row:
  `[name, qid, kind, fromKey, toKey, endKnown, lon, lat, place, placeKind('c' own coords | 'l' location coords | ''),
  enwikiTitle, participants[]]`. Wars with no end date show only in their start year; wars with no place are listed
  (swords button) but get no marker. Dates coarser than a year are dropped.
- Play mode (`game.js`, window.Game; index.html exposes what it needs as window.CG): rules-based alternate-history
  game chosen by the owner (no AI/API key). Starts from the real map on the chosen date; provinces = each feature
  cut by a 3° grid (slivers merged); nation = feature owner (`o`) or itself. Turn = 1 year, 3 actions per turn;
  gold/troops/stability/taxes/infrastructure, relations, alliances, war/peace, battles, revolts, random events,
  simple AI. Saved in localStorage (`cg-game1`). Always labelled "Alternate history"; Explore mode stays real.
- Wikidata (live, in the visitor's browser): for every visible Cliopatria polity with a Wikidata ID, the page queries
  query.wikidata.org for capitals (P36 + coordinates P625) and flags (P41) with start/end qualifiers (P580/P582),
  80 IDs per request, cached 30 days in localStorage. Rules applied:
  - Dates coarser than a year (decade/century precision) are ignored. SPARQL BCE years are astronomical (0 = 1 BCE)
    and are shifted to this app's no-year-zero numbering.
  - A statement with only a start ends the day before the next statement starts (or at the polity's record end).
  - Capital with no dates at all: shown only if it is the polity's single P36 statement; drawn with a dashed ring and
    labelled "Wikidata gives no dates".
  - Flags: shown only when Wikidata dates them. Undated flags are not shown; the info card says so.
  - Wikidata is only used where CShapes/peacesciencer give no capital or flag. Toggle in the Layers panel.
  Flag images come from Wikimedia Commons thumbnails (URL built from the MD5 of the file name).
- `data/c*.json` — border records split into time chunks. Each record: `{i: nameIndex, f: fromKey, t: toKey,
  g: geometry, o?: ownerNameIndex, st?: status, fl?: flagCode}`. Dates are integer keys `year*512 + month*32 + day`.
  Geometry is a MultiPolygon of delta-encoded integer rings on a 0.005° grid (divide by 200).
- `data/index.json` — `{chunks: [[fromYear, toYear, file]], names: [[name, kind(p/c/r), memberOf, wiki, wikidata, fromKey, toKey, source]]}`.
- `data/capitals.json` — `[capital, lon, lat, stateName, fromKey, toKey, isDependency]`.
- `data/flags.png` + `flags.json` — sprite sheet of flags (code → [x, y, w, h]).
- `data/land.json` — Natural Earth 50m land (atlas base). `earth.jpg` (NASA Blue Marble) is no longer used by the page.

Preview locally: run `python3 -m http.server 8000` in the repository root, then open http://localhost:8000.
Live site (once GitHub Pages is on, deploying `main` from the root): https://spagz11.github.io/chronoglobe-/

## How the data was built (`build/`)
`build3.js` merges three sources; `eras.js` holds period-correct names and flag date ranges; `rda.py` reads R data
files; `sprite.js` renders the flag sheet. Paths inside point to `/home/claude/dl/...` from the original session —
re-download the sources and update the paths before re-running.
- Before 3400 BCE: Historical Basemaps — github.com/aourednik/historical-basemaps (GPL-3.0), approximate cultural regions.
- 3400 BCE–1885: Cliopatria — github.com/Seshat-Global-History-Databank/cliopatria (CC BY 4.0), yearly resolution.
- 1886–2019: CShapes 2.0 — github.com/cran/cshapes (`inst/extdata/cshapes_2_gw.topojson.xz`), exact start/end days,
  capitals, colony status and owner. 2020–2024 currently repeats the 2019 borders.
- Capitals 1816–1885: peacesciencer (github.com/svmiller/peacesciencer, `data/gw_capitals.rda`, `gw_states.rda`).
- Flags: github.com/kent1D/svg-flags (public domain, from Wikimedia Commons). Satellite imagery: Esri World Imagery. Map library: MapLibre GL JS (BSD-3).
- Wars: Wikidata (CC0), via build/wars.py (query service for names/places/participants, wbgetentities API for dates;
  answers cached in build/.wikidata-cache/, which is git-ignored). Flag start limits: build/fix_flags.py.
Keep the attribution footer in index.html in step with the sources used.

## Rules from the owner
- Use only real, sourced data. Never invent or interpolate borders between dates; if data is missing, say so in the UI.
  (Exception agreed with the owner: Play mode is a game and is clearly labelled as alternate history.)
- Show period-correct names and flags (a flag appears only while that design was actually in use).
- Keep it as easy to use as Google Maps / Google Earth, on phones as well as desktop.

## Suggested next steps (agree the order with the owner)
1. DONE: GitHub repo Spagz11/chronoglobe-, GitHub Pages from `main` root.
2. DONE: MapLibre globe + Esri World Imagery. Possible extras: 3D terrain (needs a DEM tile source), and checking
   Esri's terms for heavy/commercial use (an ArcGIS location-services key may then be required).
3. DONE (live in browser): Wikidata capitals and flags. Still open: inception/dissolution dates (P571/P576), and
   optionally a build script that snapshots the Wikidata answers into `data/` so the site doesn't depend on it live.
4. Load full-resolution borders when zoomed in (two levels of detail), and consider vector tiles for speed.
5. Optional layers: cities, battles, trade routes — only from documented datasets.
