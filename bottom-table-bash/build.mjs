// Copies the unlisted Bottom Table Bash page into the built site, after `astro build`.
// The page is plain HTML, CSS and JavaScript and shares nothing with the Astro site.
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PAGE_PATH } from "./worker/lib.js";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const dist = here("../dist");
if (!existsSync(dist)) throw new Error("Run `astro build` first");
const out = dist + PAGE_PATH;
mkdirSync(out, { recursive: true });
cpSync(here("./site"), out, { recursive: true });
cpSync(here("../node_modules/d3/dist/d3.min.js"), out + "/d3.min.js");
console.log(`Bottom Table Bash page copied to dist${PAGE_PATH}/`);
