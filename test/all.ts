// Runs the fast tests of the app and of the teams, and the teams' type check, at the same time. Each says all it has to say in one piece.
//   npm test -- --test-shard=1/5    one part of the tests, as on GitHub. The app and the teams both begin with their slowest files, so the teams' part is another one than the app's.
import { together } from "./together.ts";
import { turn } from "./turn.ts";

await turn(["test/*.test.ts"]);
const given = process.argv.slice(2), after = (args: string[]) => (args.length ? ["--", ...args] : []);
const others = given.map((word) => word.replace(/^--test-shard=(\d+)\/(\d+)$/, (_, part, of) => `--test-shard=${((Number(part) + 2) % of) + 1}/${of}`));
const PARTS = { "the app's tests": ["run", "test:app", ...after(given)], "the teams' type check": ["run", "types", "--workspace", "team"], "the teams' tests": ["test", "--workspace", "team", ...after(others)] };
await together(Object.fromEntries(Object.entries(PARTS).map(([name, args]) => [name, ["npm", "--silent", ...args]])));
