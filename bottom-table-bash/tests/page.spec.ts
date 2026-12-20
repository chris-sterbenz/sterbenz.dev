import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { PAGE_PATH, parseCsv, readJsonFeed } from "../worker/lib.js";

const feed = parseCsv(
  readFileSync(new URL("./fixtures/feed.csv", import.meta.url), "utf8"),
);
// What the sheet showed for the same results, captured at the same time.
const sheet = JSON.parse(
  readFileSync(
    new URL("./fixtures/sheet-scores.json", import.meta.url),
    "utf8",
  ),
) as { players: { player: string; delta: number }[] };

const signed = (v: number) =>
  (v > 0 ? "+" : v < 0 ? "-" : "") + Math.abs(v).toFixed(1);

async function serve(page: Page, matches: string[][] | null) {
  await page.unroute(`**${PAGE_PATH}/data.json`);
  await page.route(`**${PAGE_PATH}/data.json`, (route) =>
    matches
      ? route.fulfill({
          json: { updated: new Date().toISOString(), matches },
        })
      : route.fulfill({ status: 502, json: { error: "down" } }),
  );
}

test("recomputes the sheet's scores from the results feed", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await serve(page, feed);
  await page.goto(`${PAGE_PATH}/`);

  const rows = page.locator("#leaderboard .btb-row");
  await expect(rows).toHaveCount(6);
  const expected = [...sheet.players].sort((a, b) => b.delta - a.delta);
  for (const [i, p] of expected.entries()) {
    await expect(rows.nth(i).locator(".name")).toHaveText(p.player);
    await expect(rows.nth(i).locator(".val")).toHaveText(signed(p.delta));
  }
  await expect(page.locator("#league tbody tr")).toHaveCount(20);
  await expect(page.locator("#stats tbody tr")).toHaveCount(6);
  await expect(page.locator("#odds .btb-odd")).toHaveCount(6);
  await expect(page.locator("#race svg")).toBeVisible();
  expect(problems).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("reads the JSON feed's rows, with UTC kickoffs, the same way", async ({
  page,
}) => {
  // The saved JSON feed holds the same 155 results the sheet had counted.
  const body = readFileSync(
    new URL("./fixtures/live-feed.json", import.meta.url),
    "utf8",
  );
  const rows = await readJsonFeed((async () => new Response(body)) as never);
  await serve(page, rows);
  await page.goto(`${PAGE_PATH}/`);
  const rowsOnPage = page.locator("#leaderboard .btb-row");
  const expected = [...sheet.players].sort((a, b) => b.delta - a.delta);
  for (const [i, p] of expected.entries())
    await expect(rowsOnPage.nth(i).locator(".val")).toHaveText(signed(p.delta));
  await expect(page.locator('[data-draw="t-counted"]')).toHaveText("155");
});

test("picks up new results without a reload", async ({ page }) => {
  await serve(page, feed);
  await page.goto(`${PAGE_PATH}/`);
  const nik = page.locator("#leaderboard .btb-row", { hasText: "Nik" });
  await expect(nik.locator(".val")).toHaveText("+6.0");

  // Leeds win 3-0 at Aston Villa: 30 points from 17, against 49.78 × 17 / 38.
  const next = feed.map((r) =>
    r[4] === "Aston Villa" && r[5] === "Leeds"
      ? [...r.slice(0, 6), "0 - 3"]
      : r,
  );
  await serve(page, next);
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect(nik.locator(".val")).toHaveText("+7.7");
  await expect(nik.locator(".sub")).toHaveText("Leeds, 30 pts from 17");
});

test("says so when the feed cannot be read", async ({ page }) => {
  await serve(page, null);
  await page.goto(`${PAGE_PATH}/`);
  await expect(page.locator("#leaderboard")).toContainText("didn’t load");
});

test("refuses a feed that renames a club rather than show wrong scores", async ({
  page,
}) => {
  await serve(
    page,
    feed.map((r) => r.map((v) => (v === "Hull" ? "Hull City" : v))),
  );
  await page.goto(`${PAGE_PATH}/`);
  await expect(page.locator("#leaderboard")).toContainText("didn’t load");
  await expect(page.locator("#league")).toContainText("didn’t load");
});

test("is unlisted: not linked from the site and kept out of search", async ({
  page,
  request,
}) => {
  const home = await request.get("/");
  expect(await home.text()).not.toContain(PAGE_PATH);
  const response = await page.goto(`${PAGE_PATH}/`);
  expect(response?.headers()["x-robots-tag"]).toContain("noindex");
  // It opens as a web page, not a file download.
  expect(response?.headers()["content-type"]).toMatch(/^text\/html/);
  expect(response?.headers()["content-disposition"]).toBeUndefined();
  await expect(page).toHaveTitle("Bottom Table Bash standings");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    /noindex/,
  );
});
