// The places that slow runs have in Docker (test/slow.ts). Each place has cores and memory of its own and is one container with a fixed name, and Docker gives a name only once. So runs of several folders never share one, also when they start at the same moment.

/** Takes up to `wanted` of all places, as many as are free, and waits if there's none. `got` hears of each at once, so it can be given back. */
export async function places({ docker, all, wanted, name, more, got, runs, pid = process.pid, say = console.log, wait = () => new Promise<void>((resolve) => setTimeout(resolve, 2_000)) }: {
  docker: (...args: string[]) => string; all: number; wanted: number; name: string; /** The rest of `docker run` for a place. */ more: (place: number) => string[]; got: (name: string) => void;
  /** Whether a slow run still has this process ID. */ runs: (pid: string) => boolean; pid?: number; say?: (text: string) => void; wait?: () => Promise<void>;
}): Promise<void> {
  /** Null if it's this run's now, or else who has it. */
  const take = (place: number): string | null => {
    const own = `${name}-${place}`;
    const [id, run] = docker("ps", "-a", "--no-trunc", "--filter", `name=^/${own}$`, "--format", '{{.ID}} {{.Label "coordinator-run"}}').split(" ");
    if (id && runs(run)) return `process ${run}`;
    // By its ID, because the name may be another run's by now.
    if (id) try { docker("rm", "-f", id); } catch { /* another run was faster */ }
    try { docker("run", "-d", "--rm", "--init", "--name", own, "--label", `coordinator-run=${pid}`, ...more(place)); } catch (error) {
      if (/already in use/.test((error as Error).message)) return "another one that has just come"; // Docker shows its container a moment later
      throw error;
    }
    got(own);
    return null;
  };
  for (let said = false; ; said = true) {
    const others: string[] = [];
    let mine = 0;
    for (let place = 0; place < all && mine < wanted; place++) {
      const run = take(place);
      if (run === null) mine++; else others.push(run);
    }
    if (mine > 0) return;
    if (!said) say(`Other slow runs have all the room in Docker (${[...new Set(others)].join(", ")}). This run waits until some is free.`);
    await wait();
  }
}
