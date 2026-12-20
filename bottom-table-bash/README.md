# Bottom Table Bash page

An unlisted page at `https://sterbenz.dev/bottom-table-bash/`, reachable only by its link. Nothing on the site links to it, and it sends `noindex` in both a meta tag and an `X-Robots-Tag` header. It mirrors the Bottom Table Bash standings dashboard: the leaderboard, race chart, simulated odds, next matches, stats, head to head and the full league table against Opta.

Everything for it lives in this folder and shares no code with the Astro site.

## Data

The page does not read the league sheet. It reads the sheet's own source and recomputes every score itself:

- **Results**: [Fixture Download](https://fixturedownload.com), the source the sheet's `Live Results Feed` tab imports. `worker/lib.js` reads its [JSON feed](https://fixturedownload.com/feed/json/epl-2026) first, because Fixture Download's CDN doesn't cache it. If that fails, it falls back to the [CSV the sheet imports](https://fixturedownload.com/download/epl-2026-GMTStandardTime.csv), which that CDN can keep for up to four hours. The Worker relays the result at `/bottom-table-bash/data.json`, because browsers can't read Fixture Download across origins, and edge-caches it for 60 seconds.
- **Opta predicted points**: frozen on 4 September 2026, so they are constants in `site/app.js` (`OPTA`).
- **Picks**: the six player–club pairs, also constants in `site/app.js` (`PICKS`).

Each player's +/- is `points − (Opta total ÷ 38) × played`, the sheet's formula. The page checks the feed every minute while it's open and redraws when a result changes.

## Files

- `site/` — the page: `index.html`, `styles.css`, `app.js` and self-hosted Barlow fonts (OFL, `site/fonts/OFL.txt`). `build.mjs` copies it and d3 into `dist/bottom-table-bash/` after `astro build`.
- `worker/index.js` — the Worker entry. Through `assets.run_worker_first` in `wrangler.jsonc` it runs only for `/bottom-table-bash` paths. Every other request goes straight to static assets.
- `worker/lib.js` — the feed relay, plus the page's headers: a Content-Security-Policy that allows the page's own scripts, which the site-wide policy forbids.
- `tests/` — Node unit tests for the Worker, and Playwright tests that run the built site in `wrangler dev`. The Playwright tests check that the recomputed scores equal what the sheet showed for the same results (`fixtures/sheet-scores.json`).

```sh
npm run build
npm run test:bash
```

## Updating

- New season: change `JSON_URL` and `FEED_URL` in `worker/lib.js` and `PICKS`/`OPTA` in `site/app.js`.
- New link: change `PAGE_PATH` in `worker/lib.js`, both `run_worker_first` lists in `wrangler.jsonc`, and the path in `playwright.config.ts`.
