// Bottom Table Bash: an unlisted page and its live results endpoint.
//
// index.js is the Worker entry. Only requests under PAGE_PATH reach this script (see `assets.run_worker_first`
// in wrangler.jsonc); the rest of the site is served as static assets without it.
//
// The results come straight from Fixture Download, the feed the league sheet
// imports. The page recomputes every score from these results; this script only
// relays the feed, because the browser cannot read it across origins.

export const PAGE_PATH = "/bash-8qmkys6x";
export const FEED_URL =
  "https://fixturedownload.com/download/epl-2026-GMTStandardTime.csv";
// The columns the page reads, by position. The fourth (the ground) is unused and
// can be blank, so it isn't checked.
export const FEED_HEADER = [
  "Match Number",
  "Round Number",
  "Date",
  null,
  "Home Team",
  "Away Team",
  "Result",
];
const FRESH_SECONDS = 60;

const PAGE_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

// RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF line ends, optional BOM.
export function parseCsv(text) {
  const rows = [];
  let row = [],
    cell = "",
    quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

export async function loadData(fetcher = fetch, now = new Date()) {
  const response = await fetcher(FEED_URL, {
    redirect: "follow",
    headers: { Accept: "text/csv" },
  });
  if (!response.ok)
    throw new Error(`Fixture Download answered ${response.status}`);
  const rows = parseCsv(await response.text());
  const header = (rows[0] || []).map((h) => h.trim());
  if (FEED_HEADER.some((name, i) => name !== null && header[i] !== name))
    throw new Error(`Unexpected feed header: ${header.join(",")}`);
  return { updated: now.toISOString(), source: FEED_URL, matches: rows };
}

async function data(request, ctx, fetcher) {
  const cache = globalThis.caches?.default;
  const key = new Request(new URL(`${PAGE_PATH}/data.json`, request.url));
  const hit = cache && (await cache.match(key));
  if (hit) return hit;
  let body;
  try {
    body = JSON.stringify(await loadData(fetcher));
  } catch (error) {
    console.error(error);
    return Response.json(
      { error: "The results feed could not be read. Try again shortly." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
  const response = new Response(body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, max-age=${FRESH_SECONDS}`,
      "X-Robots-Tag": PAGE_HEADERS["X-Robots-Tag"],
      "X-Content-Type-Options": "nosniff",
    },
  });
  if (cache) ctx.waitUntil(cache.put(key, response.clone()));
  return response;
}

// `fetcher` is only passed by the unit tests.
export async function handle(request, env, ctx, fetcher = fetch) {
  const url = new URL(request.url);
  if (url.pathname === PAGE_PATH)
    return Response.redirect(new URL(`${PAGE_PATH}/`, url).href, 301);
  if (url.pathname === `${PAGE_PATH}/data.json`) {
    if (request.method !== "GET" && request.method !== "HEAD")
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    return data(request, ctx, fetcher);
  }
  const asset = await env.ASSETS.fetch(request);
  if (!url.pathname.startsWith(`${PAGE_PATH}/`)) return asset;
  const response = new Response(asset.body, asset);
  for (const [name, value] of Object.entries(PAGE_HEADERS))
    response.headers.set(name, value);
  // Always open in the browser, never as a download.
  response.headers.delete("Content-Disposition");
  if (url.pathname.endsWith("/") || url.pathname.endsWith(".html"))
    response.headers.set("Cache-Control", "no-cache");
  return response;
}
