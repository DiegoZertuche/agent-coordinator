// What every browser check looks for, against the stand-in and against a throwaway T3.
import type { Page } from "playwright-core";

export const SIZES = { wide: [1440, 900], laptop: [1280, 800], small: [1024, 768], phone: [390, 844], slim: [360, 740], short: [390, 600], sideways: [844, 390] } as const;
/** Sizes that are a phone. */
const PHONES: string[] = ["phone", "slim", "short", "sideways"];
export const isPhone = (size: Size) => PHONES.includes(size);
export type Size = keyof typeof SIZES;

/** How to open a window of this size. The phone is emulated, with touch and its real pixel density. */
export const windowOf = (size: Size) => ({
  viewport: { width: SIZES[size][0], height: SIZES[size][1] },
  ...(isPhone(size) ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : {}),
});

/** Collects script errors, blocked content and requests to anywhere but the app. */
export function problemsOf(page: Page, base: string): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => { if (message.type() === "error" && !/^(Failed to load resource|WebSocket connection to )/.test(message.text())) problems.push(message.text()); });
  page.on("request", (request) => { if (!request.url().startsWith(`${base}/`) && !request.url().startsWith(`blob:${base}/`)) problems.push(`asked for ${request.url()}`); });
  return problems;
}

/** The parts of the page that scroll sideways. */
export const sideways = (page: Page) => page.evaluate(() =>
  [document.documentElement, ...document.querySelectorAll("body, #app, #list, #pane, #view, #side, #lists, pre, .ask")].filter((el) => el.scrollWidth > Math.max(el.clientWidth, el === document.documentElement ? innerWidth : 0) + 1).map((el) => el.id || el.tagName));
