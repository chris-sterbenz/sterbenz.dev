// Reads the real Fixture Download feed once and checks it has the shape the page
// expects. Run in CI before merging; the unit tests use a saved copy.
import { loadData } from "../worker/lib.js";

const data = await loadData();
const games = data.matches.slice(1);
const played = games.filter((r) => /^\s*\d+\s*-\s*\d+\s*$/.test(r[6] || ""));
if (games.length !== 380)
  throw new Error(`Expected 380 fixtures, got ${games.length}`);
if (!played.length) throw new Error("No results in the feed");
console.log(
  `Live feed OK: ${games.length} fixtures, ${played.length} with results`,
);
