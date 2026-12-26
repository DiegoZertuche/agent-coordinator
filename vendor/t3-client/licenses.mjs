// Prints T3 Code's license and that of every package bundled into client.js.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const [checkout, meta] = process.argv.slice(2);
const inputs = Object.keys(JSON.parse(readFileSync(meta, "utf8")).inputs);
const folders = new Set(inputs.flatMap((file) => file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0] ?? []));
const parts = [`T3 Code (https://github.com/pingdotgg/t3code)\n\n${readFileSync(join(checkout, "LICENSE"), "utf8").trim()}`];
for (const folder of [...folders].sort()) {
  const at = join(checkout, folder);
  const { name, version, license } = JSON.parse(readFileSync(join(at, "package.json"), "utf8"));
  const file = existsSync(at) && readdirSync(at).find((entry) => /^licen[sc]e/i.test(entry));
  parts.push(`${name} ${version} (${license})\n\n${file ? readFileSync(join(at, file), "utf8").trim() : "No license file in the package."}`);
}
console.log(parts.join(`\n\n${"-".repeat(80)}\n\n`));
