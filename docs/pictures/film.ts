// The film in the README: a question comes up, one tap answers it, and the work goes on.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright-core";
import { pause, QUESTION, stage } from "./stage.ts";

const SAYS = [
  "Four projects, each with a coordinator. None of them needs you.",
  "Juniper has a question. You see that at once.",
  "One tap answers it. You can undo that for 5 seconds.",
  "Its coordinator goes on, and tells you how it went.",
  "You can write to any of them. It’s the same chat as in T3.",
];
const LINE = 56;

/** Takes the pictures of the film, and says for how long each one shows. */
export async function film(browser: Browser, folder: string): Promise<{ file: string; ms: number }[]> {
  const st = await stage(browser, { width: 1200, height: 760, scale: 1.25 }), { page, standin, threads } = st, frames: { file: string; ms: number }[] = [];
  // What is going on stands in a line below the page. The pointer is drawn, because pictures of a page have none.
  await page.addStyleTag({ content: `body{bottom:${LINE}px!important} #app{height:${760 - LINE}px!important}
    #says{position:fixed;left:0;right:0;bottom:0;height:${LINE}px;background:#1f2a44;color:#fff;display:flex;align-items:center;gap:8px;padding:0 24px;font:500 18px/1 "IBM Plex Mono";z-index:98}
    #says i{width:9px;height:9px;border-radius:9px;background:#5f6b85} #says i.on{background:#ffd9a0} #says span{margin-left:12px}
    #hand{position:fixed;left:0;top:0;width:26px;height:26px;z-index:99;pointer-events:none;transition:transform .55s cubic-bezier(.4,0,.2,1);filter:drop-shadow(0 1px 2px #0005)}` });
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<div id="says"></div><svg id="hand" viewBox="0 0 26 26"><path d="M4 2v18l5-4.6 3 7 3.4-1.5-3-6.8H19z" fill="#1f2a44" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`));
  const say = (i: number) => page.evaluate(([says, i]) => { document.getElementById("says")!.innerHTML = `${says.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}<span>${says[i]}</span>`; }, [SAYS, i] as const);
  const move = (x: number, y: number) => page.evaluate(([x, y]) => { document.getElementById("hand")!.style.transform = `translate(${x}px,${y}px)`; }, [x, y] as const);
  const over = async (found: ReturnType<typeof page.locator>) => { const box = (await found.boundingBox())!; await move(box.x + box.width / 2, box.y + box.height / 2); };

  let filming = false, stopped = false;
  const camera = (async () => {
    while (!stopped) {
      if (!filming) { await pause(10); continue; }
      const from = performance.now(), picture = await page.screenshot({ type: "png" }), file = join(folder, `${String(frames.length).padStart(4, "0")}.png`);
      writeFileSync(file, picture);
      await pause(Math.max(0, 100 - (performance.now() - from)));
      frames.push({ file, ms: Math.round(performance.now() - from) });
    }
  })();

  try {
    await page.locator(".project", { hasText: "Postcard" }).click();
    await page.mouse.move(0, 0);
    await move(700, 470);
    await say(0);
    await pause(900);
    filming = true;
    await pause(2600);

    await st.asks("juniper", "remind", QUESTION, "The email is written.");
    await say(1);
    await pause(1700);
    const juniper = page.locator(".project", { hasText: "Juniper" });
    await over(juniper);
    await pause(800);
    await juniper.click();
    await pause(2300);

    await say(2);
    const answer = page.getByRole("button", { name: "The day before", exact: true });
    await over(answer);
    await pause(1000);
    const arrived = new Promise<void>((resolve) => { const arrive = standin.onCommand; standin.onCommand = (command) => { arrive(command); if (command.type === "message.dispatch") resolve(); }; });
    await answer.click();
    await pause(2200);
    filming = false; // the rest of the 5 seconds
    await arrived;
    await pause(300);
    filming = true;

    await say(3);
    st.store.board.changeTask("juniper", st.tasks.remind!, { now: "Trying it on a real booking.", stepsDone: 2 });
    await move(820, 620);
    threads.juniper.tool();
    standin.push("juniper");
    await pause(2200);
    st.store.board.changeTask("juniper", st.tasks.remind!, { state: "done", now: "Reminders go out the day before.", stepsDone: 3 });
    await st.writes("juniper", "Reminders now go out the day before. I tried it on a real booking, and the email arrived.");
    await pause(2600);

    await say(4);
    const lantern = page.locator(".project", { hasText: "Lantern" });
    await over(lantern);
    await pause(800);
    await lantern.click();
    await pause(700);
    await over(page.locator("#text"));
    await pause(600);
    await page.locator("#text").pressSequentially("Can you add the dates for spring?", { delay: 45 });
    await pause(400);
    await page.keyboard.press("Enter");
    await pause(1500);
    threads.lantern.tool();
    standin.push("lantern");
    await pause(2600);
  } finally {
    filming = false;
    stopped = true;
    await camera;
    await st.close();
  }
  return frames;
}
