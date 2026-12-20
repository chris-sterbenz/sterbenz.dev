// Worker entry for the unlisted Bottom Table Bash page. The logic lives in lib.js:
// Workers treat every named export of the entry module as an entrypoint.
import { handle } from "./lib.js";

export default {
  fetch: (request, env, ctx) => handle(request, env, ctx),
};
