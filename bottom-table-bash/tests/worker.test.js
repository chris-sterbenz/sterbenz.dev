import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
import {
  FEED_URL,
  PAGE_PATH,
  handle,
  loadData,
  parseCsv,
} from "../worker/lib.js";

const feed = readFileSync(
  new URL("./fixtures/feed.csv", import.meta.url),
  "utf8",
);
const origin = "https://sterbenz.dev";
const ctx = { waitUntil() {} };
const env = {
  ASSETS: {
    fetch: async (request) =>
      new Response(`asset ${new URL(request.url).pathname}`, {
        headers: {
          "Content-Security-Policy": "default-src 'none'",
          "Content-Disposition": "attachment",
        },
      }),
  },
};
const feedFetcher = (body, init = {}) => {
  const calls = [];
  const fetcher = async (url) => {
    calls.push(url);
    return new Response(body, {
      headers: { "Content-Type": "text/csv" },
      ...init,
    });
  };
  fetcher.calls = calls;
  return fetcher;
};

test("parseCsv handles quotes, CRLF, a BOM and blank lines", () => {
  assert.deepEqual(parseCsv('\uFEFFa,"b, c","say ""hi"""\r\n\r\n1,,3\n'), [
    ["a", "b, c", 'say "hi"'],
    ["1", "", "3"],
  ]);
});

test("loadData reads the Fixture Download feed the sheet imports", async () => {
  const fetcher = feedFetcher(feed);
  const data = await loadData(fetcher, new Date("2026-12-20T16:30:00Z"));
  assert.deepEqual(fetcher.calls, [FEED_URL]);
  assert.match(FEED_URL, /^https:\/\/fixturedownload\.com\//);
  assert.equal(data.updated, "2026-12-20T16:30:00.000Z");
  assert.equal(data.matches.length, 381);
  assert.deepEqual(data.matches[1], [
    "1",
    "1",
    "21/08/2026 20:00",
    "Stadium, Town",
    "Arsenal",
    "Coventry",
    "3 - 0",
  ]);
});

test("loadData refuses a feed whose columns have changed", async () => {
  await assert.rejects(
    loadData(feedFetcher("Date,Home,Away\n1,2,3\n")),
    /header/,
  );
  await assert.rejects(loadData(feedFetcher("", { status: 503 })), /503/);
});

test("data.json relays the feed as JSON with a short cache", async () => {
  const response = await handle(
    new Request(`${origin}${PAGE_PATH}/data.json`),
    env,
    ctx,
    feedFetcher(feed),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "public, max-age=60");
  assert.match(response.headers.get("x-robots-tag"), /noindex/);
  assert.equal((await response.json()).matches.length, 381);
});

test("data.json reports a feed failure without caching it", async () => {
  const response = await handle(
    new Request(`${origin}${PAGE_PATH}/data.json`),
    env,
    ctx,
    feedFetcher("nope", { status: 500 }),
  );
  assert.equal(response.status, 502);
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("data.json only answers reads", async () => {
  const response = await handle(
    new Request(`${origin}${PAGE_PATH}/data.json`, { method: "POST" }),
    env,
    ctx,
    feedFetcher(feed),
  );
  assert.equal(response.status, 405);
});

test("the page gets its own script-allowing policy and stays out of search", async () => {
  const response = await handle(
    new Request(`${origin}${PAGE_PATH}/`),
    env,
    ctx,
  );
  assert.equal(await response.text(), `asset ${PAGE_PATH}/`);
  const csp = response.headers.get("content-security-policy");
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /connect-src 'self'/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(response.headers.get("x-robots-tag"), /noindex/);
  assert.equal(response.headers.get("cache-control"), "no-cache");
  assert.equal(response.headers.get("content-disposition"), null);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
});

test("the bare path redirects to the page", async () => {
  const response = await worker.fetch(
    new Request(`${origin}${PAGE_PATH}`),
    env,
    ctx,
  );
  assert.equal(response.status, 301);
  assert.equal(response.headers.get("location"), `${origin}${PAGE_PATH}/`);
});

test("other paths are passed to static assets untouched", async () => {
  const response = await worker.fetch(new Request(`${origin}/`), env, ctx);
  assert.equal(await response.text(), "asset /");
  assert.equal(
    response.headers.get("content-security-policy"),
    "default-src 'none'",
  );
});
