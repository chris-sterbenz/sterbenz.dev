// Reads both real Fixture Download feeds and reports each, so CI logs show what
// works from a data center. Fails only if neither can be read. The unit tests
// use saved copies.
import { readCsvFeed, readJsonFeed } from "../worker/lib.js";

let ok = 0;
for (const [name, read] of [
  ["JSON feed", readJsonFeed],
  ["CSV feed", readCsvFeed],
]) {
  try {
    const games = (await read()).slice(1);
    const played = games.filter((r) =>
      /^\s*\d+\s*-\s*\d+\s*$/.test(r[6] || ""),
    );
    if (games.length !== 380)
      throw new Error(`${games.length} fixtures, not 380`);
    console.log(
      `${name} OK: ${games.length} fixtures, ${played.length} with results`,
    );
    ok++;
  } catch (error) {
    console.log(`::warning::${name} failed: ${error.message}`);
  }
}
if (!ok) process.exit(1);
