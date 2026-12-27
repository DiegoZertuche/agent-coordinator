import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { TAKES } from "./core/commands.ts";

/** Whoever speaks for the person asks this first, before any key is sent: a port that a team left behind can belong to another team by now. Every team has its own page to ask on, named by a sign of its folder. */
export const asking = (dir: string) => `/team/${createHash("sha256").update(realpathSync(dir)).digest("hex").slice(0, 16)}`;
/** What anyone gets who only asks. It does not say which team runs here, only whether it is the one that was asked for, and what a call can say. A program from before this only says "not allowed". */
export const greeting = (url: string | undefined, ...mine: string[]) => ({ error: "not allowed", ...(url?.startsWith("/team/") && { team: mine.includes(url), takes: TAKES }) });
