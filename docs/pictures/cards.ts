// The drawn pictures: the banner, the one GitHub shows when someone shares the link, and the page on a Mac with a phone beside it.
import type { Page } from "playwright-core";
import { NAMES } from "./stage.ts";

const LINES = ["One page for all your projects in T3 Code.", "See who needs you, and answer with one tap."];
const BASE = `*{box-sizing:border-box;margin:0}html,body{position:static;background:transparent;color:var(--ink);font:400 17px/1.5 "IBM Plex Mono"}
  .sheet{position:relative;overflow:hidden;background:#f7f5f0;border:3px solid var(--ink);border-radius:22px}.dots{background-image:radial-gradient(#dcd8cc 1.6px,transparent 1.7px);background-size:26px 26px}
  h1{font:700 1px/1 "Bricolage Grotesque";letter-spacing:-.02em}.floor{position:absolute;left:0;right:0;bottom:0;background:var(--rug);border-top:3px solid var(--ink)}
  .crew{position:absolute;display:flex;justify-content:space-between;align-items:flex-end}.one{display:flex;flex-direction:column;align-items:center;gap:10px}.one b{font:500 17px/1.3 "IBM Plex Mono"}.one i{font:400 14px/1.3 "IBM Plex Mono";color:var(--muted)}
  .one i.red{color:var(--alert)}.one i.green{color:var(--work)}.one .cast{width:var(--w)}
  .q{position:absolute;background:#fff;border:3px solid var(--alert);border-radius:16px}.q small,.q span{font-family:"IBM Plex Mono"}.q small{display:block;color:var(--muted)}.q h2{font:700 1px/1.15 "Bricolage Grotesque";letter-spacing:-.01em;color:var(--ink)}
  .q p{display:flex;gap:10px}.q span{border:2.5px solid var(--ink);border-radius:10px;font-weight:500}.q span:first-child{background:var(--ink);color:#fff}`;

/** The characters are the ones from the page itself, drawn by its own code. */
const crew = (canvas: { list: (seat: number, mood: string) => string; me: string }) => [
  [canvas.me, "you", "", ""], [canvas.list(0, "needs"), NAMES.juniper, "needs you", "red"], [canvas.list(1, "working"), NAMES.postcard, "working", "green"],
  [canvas.list(2, "working"), NAMES.harbor, "working", "green"], [canvas.list(3, "resting"), NAMES.lantern, "resting", ""],
].map(([picture, name, state, color]) => `<div class="one">${picture}<b>${name}</b><i class="${color}">${state || "&nbsp;"}</i></div>`).join("");

const question = `<div class="q"><small>Juniper</small><h2>When should reminders go out?</h2><p><span>The day before</span><span>That morning</span></p></div>`;
const me = `<canvas class="cast me" data-scene="me"></canvas>`;
const list = (seat: number, mood: string) => `<canvas class="cast list" data-scene="list" data-seat="${seat}" data-mood="${mood}"></canvas>`;

export const banner = `<style>${BASE}.sheet{width:1280px;height:500px}h1{font-size:92px}.t{position:absolute;left:56px;top:46px}.t p{font-size:22px;line-height:1.5;margin-top:20px;color:#3d4966}.floor{height:170px}
  .crew{left:80px;right:80px;bottom:22px;--w:126px}.one .me{width:102px}
  .q{right:52px;top:52px;width:328px;padding:15px 18px 17px}.q small{font-size:14px}.q h2{font-size:24px;margin:2px 0 13px}.q span{font-size:13px;padding:7px 11px;white-space:nowrap}</style>
  <div class="sheet dots"><div class="floor"></div><div class="t"><h1>agent-coordinator</h1><p>${LINES.join("<br>")}</p></div>${question}<div class="crew">${crew({ list, me })}</div></div>`;

export const social = `<style>${BASE}.sheet{width:1280px;height:640px;border:0;border-radius:0}h1{font-size:126px}.t{position:absolute;left:72px;top:78px}.t p{font-size:29px;line-height:1.45;margin-top:26px;color:#3d4966}.floor{height:210px}
  .crew{left:90px;right:90px;bottom:30px;--w:158px}.one .me{width:128px}</style>
  <div class="sheet dots"><div class="floor"></div><div class="t"><h1>agent-coordinator</h1><p>${LINES.join("<br>")}</p></div><div class="crew">${crew({ list, me })}</div></div>`;

const image = (png: Buffer) => `<img src="data:image/png;base64,${png.toString("base64")}">`;
export const devices = (mac: Buffer, phone: Buffer) => `<style>${BASE}.sheet{width:1280px;height:772px;background:var(--rug)}
  .mac{position:absolute;left:40px;top:40px;width:1060px;border:3px solid var(--ink);border-radius:14px;overflow:hidden;background:var(--ink)}.bar{height:30px;display:flex;align-items:center;gap:8px;padding-left:14px}.bar i{width:11px;height:11px;border-radius:11px;background:#5f6b85}
  img{display:block;width:100%}.phone{position:absolute;right:40px;bottom:36px;width:272px;border:9px solid var(--ink);border-radius:42px;overflow:hidden;background:#fff;box-shadow:0 0 0 5px var(--rug)}</style>
  <div class="sheet"><div class="mac"><div class="bar"><i></i><i></i><i></i></div>${image(mac)}</div><div class="phone">${image(phone)}</div></div>`;

/** Turns a card into a picture. The page gives its colors, fonts and characters. */
export async function draw(page: Page, html: string, scale: number): Promise<Buffer> {
  await page.setViewportSize({ width: 1300, height: 900 });
  // On top of the page, which goes on behind it.
  await page.evaluate((html) => { document.getElementById("app")!.style.display = "none"; document.body.insertAdjacentHTML("beforeend", `<div style="position:absolute;left:0;top:0;z-index:99">${html}</div>`); }, html);
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all([...document.images].map((one) => one.decode())); });
  await page.waitForTimeout(300); // the characters draw themselves
  const { x, y, width, height } = (await page.locator(".sheet").boundingBox())!;
  return page.screenshot({ clip: { x, y, width, height }, omitBackground: true, scale: scale === 1 ? "css" : "device" });
}
