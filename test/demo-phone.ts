// The demo on a real phone: `npm run demo -- --phone`. The app's own `src/tailscale.ts` makes one entry in Tailscale, on ports that only the demo has.
import { createInterface } from "node:readline";
import { config } from "../src/config.ts";
import { squares } from "../src/qr.ts";
import type { Store } from "../src/store.ts";
import { Tailscale, type Reach, type Trouble } from "../src/tailscale.ts";
import { inSession } from "../src/teams.ts";
import type { Address, Web } from "../src/web.ts";

/** The port on this Mac that Tailscale leads to, and the first of the 17 in Tailscale. It's always the same one here, so what a killed demo left can be told from everything else. */
export const DEMO = { port: 4958, httpsPort: 8484 };
const OFF = "npm run demo -- --phone off", LAST = DEMO.httpsPort + 16;
/** Tests have one of their own, because several can run at once. */
const PORT = Number(process.env.DEMO_PHONE_PORT ?? DEMO.port);

const WHY: Partial<Record<Trouble, string>> = {
  missing: "Tailscale isn't on this Mac. Install it on both and sign in to the same account: https://tailscale.com/download",
  stopped: "Tailscale is off on this Mac. Turn it on and sign in.",
  "no-https": "Tailscale has no HTTPS certificates. Turn them on in its admin console, under DNS, together with MagicDNS.",
  port: `Another program on this Mac uses port ${PORT}, most likely another demo with --phone. Stop that one with Ctrl+C.`,
  taken: `Every address that the demo can have in Tailscale, port ${DEMO.httpsPort} to ${LAST}, is taken by something else.`,
  "others-changed": "Another entry in Tailscale changed at the same moment. The demo only made its own. To check yours: tailscale serve status",
};
const whyOf = (why: Trouble) => WHY[why] ?? "Tailscale didn't do it.";

/** A QR code in the colors of paper, whatever the terminal's own are. Each letter is two squares, one above the other. */
export function inTerminal(code: string[]): string {
  const EDGE = 4, wide = code.length + 2 * EDGE, light = "0".repeat(wide), edge = Array(EDGE).fill(light);
  const rows = [...edge, ...code.map((row) => `${"0".repeat(EDGE)}${row}${"0".repeat(EDGE)}`), ...edge, light], color = (square: string) => (square === "1" ? 16 : 231);
  return Array.from({ length: Math.ceil((code.length + 2 * EDGE) / 2) }, (_, i) => `${[...rows[2 * i]].map((top, x) => `\x1b[38;5;${color(top)};48;5;${color(rows[2 * i + 1][x])}m▀`).join("")}\x1b[0m`).join("\n");
}

/** Whether the demo should come to a phone. Whatever doesn't start a demo ends here. */
export async function wantsPhone(args: string[]): Promise<boolean> {
  if (!args.includes("--phone")) return false;
  const end = (text: string, code: number): never => { console.log(text); process.exit(code); };
  // T3 gives its threads' shells an ID, also those of agents that don't say it themselves.
  if (inSession() || process.env.T3CODE_THREAD_ID) end("This is an agent's session, and only you can open the demo to your phone. Run it yourself in Terminal.", 1);
  if (args.length === 1) return true;
  if (args.join(" ") !== "--phone off") end(`Use it like this: npm run demo -- --phone\nTo take away what a killed demo left in Tailscale: ${OFF}`, 1);
  const why = await sweep();
  return end(why === null ? "Tailscale has nothing of the demo any more." : `What a demo left in Tailscale couldn't be taken away. ${whyOf(why)}`, why === null ? 0 : 1);
}

/** Takes away every entry that leads to the demo's port, and says why if that didn't work. Nobody has to remember where it was. */
async function sweep(): Promise<Trouble | null> {
  let at: string | null = null;
  const store = { setting: () => at, set: (_: string, value: string | null) => { at = value; } } as unknown as Store;
  const tailscale = new Tailscale({ command: config().tailscale, store, port: PORT, needed: () => false, door: { open: async () => true, close: async () => {} } });
  for (let port = DEMO.httpsPort; port <= LAST; port++) {
    store.set("httpsPort", String(port));
    const reach = await tailscale.withdraw();
    if (reach.state === "trouble") return reach.why;
  }
  return null;
}

/** `here` is what the window calls the app that opens as a phone on this Mac. */
export function realPhone(store: Store, web: () => Web, here: () => Address) {
  const tailscale = new Tailscale({
    command: config().tailscale, store, port: PORT, from: DEMO.httpsPort, door: { open: () => web().openPhone(), close: () => web().closePhone() },
    needed: () => store.devices.list().some(({ door }) => door === "phone") || web().codes.open(Date.now()) || web().adding > 0,
  });
  /** Without Tailscale, only that window comes in. */
  let alone = false, over = false, busy = false;
  const publish = async (): Promise<Reach> => {
    if (over) return { state: "off" };
    const reach = await tailscale.publish();
    alone = tailscale.address() === null;
    if (alone) await web().openPhone();
    return reach;
  };
  /** Makes sure that a phone can get here, and prints a code for one. The code before it ends. */
  const invite = async () => {
    if (busy) return;
    busy = true;
    const reach = await publish(), far = reach.state === "on", code = over ? null : web().phoneCode();
    busy = false;
    if (over) return;
    if (reach.state === "trouble") console.log(`\nYour phone can't get here. ${whyOf(reach.why)}\nEverything else in the demo works. Press Enter to try again.`);
    if (code === null) return;
    const { hash } = new URL(code.link), window = `${here().origin}/${hash}`;
    if (!far) return console.log(`This one opens as a phone on this Mac, best in a narrow window:\n${window}`);
    console.log(`\n${inTerminal(squares(code.link))}\n${code.link}
Scan it with the phone's camera. The phone needs Tailscale too, turned on and with the same account. If it asks for a code: ${code.digits.slice(0, 4)} ${code.digits.slice(4)}
It lets in one phone, for 10 minutes. Press Enter for a new one, or choose "Add a phone" in the "…" menu.
On the home screen it works as long as the demo runs. The next demo asks that phone for a new code.
Or use it up on this Mac, in a narrow window: ${window}`);
  };
  const input = createInterface({ input: process.stdin }).on("line", () => void invite());
  store.devices.on("change", () => void tailscale.look());
  tailscale.on("change", () => web().onDevices());
  tailscale.start();
  // A closed terminal takes no more words, and that mustn't end the demo before its entry is gone.
  for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
  return {
    door: { port: PORT, address: () => tailscale.address() ?? (alone ? here() : null), reach: () => tailscale.reach(), publish },
    invite,
    /** Takes the entry away. Ctrl+C also ends a `tailscale` that is at work right now, and people press it more than once, so it's tried again for about 6 seconds, and longer where each try takes long. */
    async close() {
      over = true;
      input.close();
      const had = store.setting("httpsPort") !== null;
      let reach = await tailscale.withdraw();
      for (let left = 12; reach.state === "trouble" && reach.why === "failed" && left > 0; left--) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        reach = await tailscale.withdraw();
      }
      await tailscale.stop();
      if (reach.state !== "trouble") { if (had) console.log("\nThe demo's address is gone from Tailscale."); }
      else console.log(`\nThe demo's address is still in Tailscale. ${whyOf(reach.why)}\nTo take it away: ${OFF}`);
    },
  };
}
