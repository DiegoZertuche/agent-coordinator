// Says in plain words if a Node is too old for the app. The versions come from `engines` in package.json.
// It also runs on its own before anything else, on an old Node too, so it uses only what Node 18 can read and run:
//   node src/node-version.cjs [what to do then, instead of the line for whoever typed the command]

// ">=22.20 <23" is one line of Node from a version on, and ">=24.7" is everything from there on.
const ranges = require("../package.json").engines.node.split("||").map((range) => /^>=(\d+)\.(\d+)(?: <(\d+))?$/.exec(range.trim()).slice(1).map((part) => (part === undefined ? Infinity : Number(part))));

/** What to tell someone with this Node, or null if it's fine. */
module.exports = function tooOld(version = process.versions.node, then = "") {
  const [major, minor] = version.split(".").map(Number);
  if (ranges.some(([from, least, end]) => (major > from || (major === from && minor >= least)) && major < end)) return null;
  const needs = ranges.map(([from, least, end]) => (end === Infinity ? `Node ${from}.${least} or newer` : `Node ${from} from ${from}.${least} on`)).join(", or ");
  return `This app needs ${needs}. You have Node ${version}.${then ? ` ${then}` : "\nInstall a newer one from https://nodejs.org, then run this again."}`;
};

if (require.main === module) {
  const said = module.exports(process.versions.node, process.argv[2]);
  if (said) {
    console.log(said);
    process.exitCode = 1;
  }
}
