// Loaded into every Node program that the tests start. The person's own T3, app and teams may run on this computer, at the ports below. Here nobody can take one of those,
// as if they always run, and nobody gets through to them. A try to do that is written down, and the run fails.
import { createHash } from "node:crypto";
import fs, { appendFileSync } from "node:fs";
import http from "node:http";
import { registerHooks, stripTypeScriptTypes, syncBuiltinESMExports } from "node:module";
import net from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REAL = [3773, 4747, 4748, 4870], portOf = ([to]) => Number(typeof to === "object" && to ? to.port : to);
const no = (what, code, port) => Object.assign(new Error(`${what} ${code} 127.0.0.1:${port}`), { code, syscall: what, port });
const { connect } = net.Socket.prototype, { listen } = net.Server.prototype;
net.Socket.prototype.connect = function (...a) {
  const port = portOf(Array.isArray(a[0]) ? a[0] : a); if (!REAL.includes(port)) return connect.apply(this, a);
  if (process.env.TEST_REACHED) appendFileSync(process.env.TEST_REACHED, `port ${port}, from ${process.argv.slice(1, 3).join(" ")}\n`);
  process.nextTick(() => this.destroy(no("connect", "ECONNREFUSED", port))); return this;
};
net.Server.prototype.listen = function (...a) {
  const port = portOf(a); if (!REAL.includes(port)) return listen.apply(this, a);
  process.nextTick(() => this.emit("error", no("listen", "EADDRINUSE", port))); return this;
};
// A server of a test ends no connection that has nothing to do. A test and its server are often one program, and when a busy computer lets that stand still for seconds, the
// next request would go out on a connection that ends at that moment. A browser tries again then, and `fetch` doesn't.
http.Server.prototype.listen = function (...a) { this.keepAliveTimeout = 0; return net.Server.prototype.listen.apply(this, a); };
// On a Mac this has the disk write down all it holds, one program after the other, so tests side by side would wait for each other. It only matters when the power goes, which no test tries.
fs.fsyncSync = (file) => { fs.fstatSync(file); };
syncBuiltinESMExports();
// Node takes the types out of a file each time a program starts, and that's most of what a start costs. The tests start thousands, so here Node does it once for each text and keeps what came out.
const { TEST_JS } = process.env;
if (TEST_JS) registerHooks({ load(url, context, next) {
  if (context.format !== "module-typescript" || url.includes("/node_modules/")) return next(url, context); // Node refuses such a file in a package, and says so
  const text = fs.readFileSync(fileURLToPath(url), "utf8"), kept = join(TEST_JS, createHash("sha1").update(text).digest("hex"));
  let source; try { source = fs.readFileSync(kept, "utf8"); } catch {
    source = stripTypeScriptTypes(text);
    // Another program may be reading or keeping the same one, and the folder may have gone with its run.
    try { fs.writeFileSync(`${kept}.${process.pid}`, source); fs.renameSync(`${kept}.${process.pid}`, kept); } catch {}
  }
  return { format: "module", source, shortCircuit: true };
} });
