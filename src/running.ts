// Asks the app that is running, through a file only this user can open.
import { connect as dial } from "node:net";

export type Running = { /** Signs one browser in. */ link: string; /** Which version runs. Null for one from before it could say. */ build: string | null; background: boolean };

/** Its answer, or null if none runs, also when a crash left the file behind. */
export function askRunning(socket: string): Promise<Running | null> {
  return new Promise((resolve) => {
    let text = "";
    dial(socket)
      .on("data", (chunk) => (text += chunk))
      .on("end", () => {
        const [link, more = "{}"] = text.split("\n");
        if (!link) return resolve(null);
        const { build = null, background = false } = JSON.parse(more || "{}");
        resolve({ link, build, background });
      })
      .on("error", () => resolve(null));
  });
}

/** Waits until it answers as wanted, for so long at most. */
export async function awaitRunning(socket: string, right: (running: Running) => boolean, patience: number): Promise<Running | null> {
  for (const end = Date.now() + patience; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 200))) {
    const running = await askRunning(socket);
    if (running && right(running)) return running;
  }
  return null;
}
