# Chronoglobe — interactive historical world map

## What this is
A Google-Earth-style globe with a timeline. The user picks any date (day, month or year steps; 1/5/10/50-year jumps)
and sees the nations, borders, capitals and flags of that moment. The owner is a beginner at coding: explain
what you are doing in plain language, keep steps small, and show them how to preview changes.

## Current state (working prototype, at the repository root)
- `index.html` — the whole app: d3 v7 (CDN) on canvas + a WebGL layer that wraps NASA Blue Marble around the globe.
  Features: globe/flat views, satellite/atlas base, fill by colour/flag/none, capitals, search, info cards,
  timeline with day/month/year stepping and playback.
- `data/c*.json` — border records split into time chunks. Each record: `{i: nameIndex, f: fromKey, t: toKey,
  g: geometry, o?: ownerNameIndex, st?: status, fl?: flagCode}`. Dates are integer keys `year*512 + month*32 + day`.
  Geometry is a MultiPolygon of delta-encoded integer rings on a 0.005° grid (divide by 200).
- `data/index.json` — `{chunks: [[fromYear, toYear, file]], names: [[name, kind(p/c/r), memberOf, wiki, wikidata, fromKey, toKey, source]]}`.
- `data/capitals.json` — `[capital, lon, lat, stateName, fromKey, toKey, isDependency]`.
- `data/flags.png` + `flags.json` — sprite sheet of flags (code → [x, y, w, h]).
- `data/earth.jpg` — NASA Blue Marble 4096×2048 (public domain). `land.json` — Natural Earth 50m land.

Preview locally: run `python3 -m http.server 8000` in the repository root, then open http://localhost:8000.

## How the data was built (`build/`)
`build3.js` merges three sources; `eras.js` holds period-correct names and flag date ranges; `rda.py` reads R data
files; `sprite.js` renders the flag sheet. Paths inside point to `/home/claude/dl/...` from the original session —
re-download the sources and update the paths before re-running.
- Before 3400 BCE: Historical Basemaps — github.com/aourednik/historical-basemaps (GPL-3.0), approximate cultural regions.
- 3400 BCE–1885: Cliopatria — github.com/Seshat-Global-History-Databank/cliopatria (CC BY 4.0), yearly resolution.
- 1886–2019: CShapes 2.0 — github.com/cran/cshapes (`inst/extdata/cshapes_2_gw.topojson.xz`), exact start/end days,
  capitals, colony status and owner. 2020–2024 currently repeats the 2019 borders.
- Capitals 1816–1885: peacesciencer (github.com/svmiller/peacesciencer, `data/gw_capitals.rda`, `gw_states.rda`).
- Flags: github.com/kent1D/svg-flags (public domain, from Wikimedia Commons). Imagery: github.com/vasturiano/three-globe example img.
Keep the attribution footer in index.html in step with the sources used.

## Rules from the owner
- Use only real, sourced data. Never invent or interpolate borders between dates; if data is missing, say so in the UI.
- Show period-correct names and flags (a flag appears only while that design was actually in use).
- Keep it as easy to use as Google Maps / Google Earth, on phones as well as desktop.

## Suggested next steps (agree the order with the owner)
1. Put the project in a git repository and host it (GitHub Pages, Netlify, Vercel or Cloudflare Pages), so it has a real URL.
2. Switch the globe to CesiumJS or MapLibre GL with real satellite tiles (e.g. Esri World Imagery, Mapbox, MapTiler —
   check each provider's terms and whether an API key is needed) for Google-Earth-level zoom and 3D terrain.
3. Pull from Wikidata (SPARQL at query.wikidata.org) using the Wikidata IDs already in Cliopatria: capitals with
   coordinates and dates (P36), flag images and dates (P41, from Wikimedia Commons), inception/dissolution dates (P571/P576).
   This fills capitals and flags before 1816 and gives exact dates for many earlier changes.
4. Load full-resolution borders when zoomed in (two levels of detail), and consider vector tiles for speed.
5. Optional layers: cities, battles, trade routes — only from documented datasets.
