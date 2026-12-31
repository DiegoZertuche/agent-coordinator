import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Says that whatever has this port takes calls and never answers, so a look at it gives up after its second, as it does for everyone. With all others it waits here (apart.mjs), because a busy computer can take longer. */
export function silent(port: number, is = true) {
  const { TEST_SILENT } = process.env; if (!TEST_SILENT) return; // the demo and the live checks wait as everyone does
  const file = join(TEST_SILENT, String(port)); if (is) writeFileSync(file, ""); else rmSync(file, { force: true });
}
