import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../worker/index.js";
import {
  FEED_URL,
  JSON_URL,
  PAGE_PATH,
  handle,
  loadData,
  parseCsv,
  readCsvFeed,
  readJsonFeed,
} from "../worker/lib.js";

const fixture = (name) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const feed = fixture("feed.csv");
// Both feeds as Fixture Download served them on 20 December 2026.
const liveJson = fixture("live-feed.json");
const liveCsv = fixture("live-feed.csv");
// Answers by URL: a string is a 200 body, a number an error status.
const byUrl = (answers) => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, init });
    const a = answers[url];
    return typeof a === "number"
      ? new Response("blocked", { status: a })
      : new Response(a, { status: 200 });
  };
  fetcher.calls = calls;
  return fetcher;
};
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

test("loadData reads Fixture Download's JSON feed first", async () => {
  const fetcher = byUrl({ [JSON_URL]: liveJson, [FEED_URL]: liveCsv });
  const data = await loadData(fetcher, new Date("2026-12-20T16:30:00Z"));
  assert.deepEqual(
    fetcher.calls.map((c) => c.url),
    [JSON_URL],
  );
  assert.match(fetcher.calls[0].init.headers["User-Agent"], /sterbenz\.dev/);
  assert.equal(data.source, JSON_URL);
  assert.equal(data.updated, "2026-12-20T16:30:00.000Z");
  assert.equal(data.matches.length, 381);
  assert.deepEqual(data.matches[1], [
    "1",
    "1",
    "2026-08-21T19:00:00.000Z",
    "Emirates Stadium",
    "Arsenal",
    "Coventry",
    "3 - 0",
  ]);
});

test("loadData falls back to the CSV the sheet imports", async () => {
  const fetcher = byUrl({ [JSON_URL]: 406, [FEED_URL]: feed });
  const data = await loadData(fetcher);
  assert.deepEqual(
    fetcher.calls.map((c) => c.url),
    [JSON_URL, FEED_URL],
  );
  assert.equal(data.source, FEED_URL);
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

test("loadData names both feeds when neither can be read", async () => {
  await assert.rejects(
    loadData(byUrl({ [JSON_URL]: 406, [FEED_URL]: 503 })),
    /406.*503/,
  );
});

test("the JSON and CSV feeds carry the same fixtures and results", async () => {
  const json = await readJsonFeed(byUrl({ [JSON_URL]: liveJson }));
  const csv = await readCsvFeed(byUrl({ [FEED_URL]: liveCsv }));
  const key = (rows) =>
    rows
      .slice(1)
      .map((r) => [r[0], r[1], r[4], r[5], r[6]].join("|"))
      .sort();
  assert.deepEqual(key(json), key(csv));
  // Same kickoff: 20:00 UK time in August is 19:00 UTC.
  assert.equal(json.find((r) => r[0] === "1")[2], "2026-08-21T19:00:00.000Z");
  assert.equal(csv.find((r) => r[0] === "1")[2], "21/08/2026 20:00");
});

test("loadData refuses feeds whose shape has changed", async () => {
  await assert.rejects(
    loadData(
      byUrl({ [JSON_URL]: "{}", [FEED_URL]: "Date,Home,Away\n1,2,3\n" }),
    ),
    /no matches.*header/,
  );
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
