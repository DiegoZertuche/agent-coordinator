// Makes the pictures in docs/images again: `node docs/pictures/make.ts`, or only some of them: `… cards devices office film`.
// It needs Google Chrome, and `img2webp` for the film (brew install webp). It takes about a minute.
import { execFileSync } from "node:child_process";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hidden } from "../../test/private.ts";
import { temp } from "../../test/temp.ts";
import { banner, devices, draw, social } from "./cards.ts";
import { film } from "./film.ts";
import { chrome, pause, QUESTION, stage } from "./stage.ts";

const OUT = join(import.meta.dirname, "../images"), browser = await chrome();
mkdirSync(OUT, { recursive: true });
const said = (file: string) => console.log(`${file}  ${Math.round(statSync(join(OUT, file)).size / 1024)} KB`);
function save(name: string, png: Buffer) {
  const more = hidden(png);
  if (more.length > 0) throw new Error(`${name}.png has more in it than the picture: ${more.join(", ")}`);
  writeFileSync(join(OUT, `${name}.png`), png);
  said(`${name}.png`);
}

const makes: Record<string, () => Promise<void>> = {
  async cards() {
    // GitHub wants the second one small.
    for (const [name, html, scale] of [["banner", banner, 2], ["social", social, 1]] as const) {
      const st = await stage(browser);
      save(name, await draw(st.page, html, scale));
      await st.close();
    }
  },
  async devices() {
    const [mac, phone] = await Promise.all([stage(browser), stage(browser, { phone: true })]), shots: Buffer[] = [];
    for (const st of [mac, phone]) {
      await st.asks("juniper", "remind", QUESTION, "The email is written.");
      if (st === mac) {
        await st.page.locator(".project", { hasText: "Juniper" }).click();
        await st.page.mouse.move(700, 500); // the list stays as it was while someone points at it
      }
      await st.page.getByText(QUESTION.text).first().waitFor();
      await pause(1200);
      shots.push(await st.page.screenshot());
    }
    save("devices", await draw(mac.page, devices(shots[0], shots[1]), 2));
    await Promise.all([mac.close(), phone.close()]);
  },
  async office() {
    const [mac, phone] = await Promise.all([stage(browser, { teams: true }), stage(browser, { teams: true, phone: true })]);
    await mac.page.getByText("Office", { exact: true }).first().click();
    await phone.page.getByText("Trail Map", { exact: true }).first().click();
    await phone.page.getByRole("button", { name: "Start", exact: true }).first().waitFor();
    await pause(7000); // until everyone is where they work
    save("office", await draw(mac.page, devices(await mac.page.screenshot(), await phone.page.screenshot()), 2));
    await Promise.all([mac.close(), phone.close()]);
  },
  async film() {
    const folder = temp(null, { name: "coordinator-film-" }), frames = await film(browser, folder);
    execFileSync("img2webp", ["-loop", "0", "-lossy", "-q", "62", "-m", "4", ...frames.flatMap(({ file, ms }) => ["-d", String(ms), file]), "-o", join(OUT, "in-use.webp")], { stdio: "ignore" });
    said("in-use.webp");
    console.log(`${frames.length} pictures, ${(frames.reduce((sum, { ms }) => sum + ms, 0) / 1000).toFixed(1)} s`);
  },
};
const asked = process.argv.slice(2), odd = asked.find((name) => !makes[name]);
try {
  if (odd) throw new Error(`There is no "${odd}". There is: ${Object.keys(makes).join(", ")}.`);
  for (const name of asked.length > 0 ? asked : Object.keys(makes)) await makes[name]();
} finally {
  await browser.close();
}
