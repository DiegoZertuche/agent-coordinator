import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { constants, createGzip } from "node:zlib";
import type { Alerts } from "./alerts.ts";
import type { Answers } from "./answers.ts";
import { Problem } from "./board.ts";
import { build } from "./build.ts";
import { Codes, hash } from "./codes.ts";
import { names } from "./copy.ts";
import type { Door } from "./devices.ts";
import { FilesGone, NotAllowed, Unwritable, writtenId } from "./gate.ts";
import type { Instructions } from "./instructions.ts";
import type { Link } from "./link.ts";
import { traceOf } from "./log.ts";
import { blocks } from "./markdown.ts";
import type { ModelPicks } from "./model-picks.ts";
import { groupsOf, shownOf, type Choice } from "./models.ts";
import { LIMIT, kindOf, openPicture } from "./pictures.ts";
import { squares } from "./qr.ts";
import type { Push } from "./push.ts";
import type { Page } from "./render.ts";
import { Screen } from "./screen.ts";
import { Refusal, type Setups } from "./setup.ts";
import type { Project, Store } from "./store.ts";
import { BUILT_FOR, Declined } from "./t3.ts";
import { road } from "./road.ts";
import type { Reach } from "./tailscale.ts";
import type { Talks } from "./talks.ts";
import { askOf, type TeamAnswers } from "./team-answers.ts";
import type { TeamCare } from "./team-care.ts";
import { Changed, type TeamSetups } from "./team-setup.ts";
import type { TeamBoard } from "./team-board.ts";
import type { ShownTeam, TeamView } from "./team-view.ts";
import type { Known, Reply, Teams } from "./teams.ts";
import { MOST, NotTaken, receive } from "./uploads.ts";
import type { View } from "./view.ts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT as ONLY_FILES } from "../vendor/t3-client/client.js";

const HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-resource-policy": "same-origin",
  "cache-control": "no-store",
};
const FILES: Record<string, string> = {
  "/": "text/html; charset=utf-8",
  "/style.css": "text/css; charset=utf-8",
  "/icon.svg": "image/svg+xml",
  "/app.js": "text/javascript; charset=utf-8",
  "/robots.js": "text/javascript; charset=utf-8",
  "/board.js": "text/javascript; charset=utf-8",
  "/teams.js": "text/javascript; charset=utf-8",
  "/wall.js": "text/javascript; charset=utf-8",
  "/office.js": "text/javascript; charset=utf-8",
  "/order.js": "text/javascript; charset=utf-8",
  "/road.js": "text/javascript; charset=utf-8",
  "/archive.js": "text/javascript; charset=utf-8",
  "/model.js": "text/javascript; charset=utf-8",
  "/context.js": "text/javascript; charset=utf-8",
  "/rules.js": "text/javascript; charset=utf-8",
  "/files.js": "text/javascript; charset=utf-8",
  "/editor.js": "text/javascript; charset=utf-8",
  "/diff.js": "text/javascript; charset=utf-8",
  "/team-new.js": "text/javascript; charset=utf-8",
  "/team-set.js": "text/javascript; charset=utf-8",
  "/setup.js": "text/javascript; charset=utf-8",
  "/devices.js": "text/javascript; charset=utf-8",
  "/alerts.js": "text/javascript; charset=utf-8",
  "/dom.js": "text/javascript; charset=utf-8",
  "/fonts/bricolage-grotesque-700.woff2": "font/woff2",
  "/fonts/ibm-plex-mono-400.woff2": "font/woff2",
  "/sw.js": "text/javascript; charset=utf-8",
  "/manifest.webmanifest": "application/manifest+json",
  "/icon-180.png": "image/png",
  "/icon-192.png": "image/png",
  "/icon-512.png": "image/png",
};
/** What a phone keeps, so the page opens without this Mac. */
const KEPT = Object.keys(FILES).filter((path) => !/^\/(sw\.js|manifest\.webmanifest|icon-\d+\.png)$/.test(path));
const PAGE = new URL("../page/", import.meta.url);
/** What the app is called, and the files that say so. */
const APP = names().app, NAMED = new Set(["/", "/sw.js", "/manifest.webmanifest"]);
const BODY_LIMIT = 1024 * 1024;
/** T3 refuses longer messages. */
const TEXT_LIMIT = 120_000;
/** The team puts some words of its own around it. */
const TEAM_LIMIT = 100_000;
/** Text can grow many times a second. The page doesn't need each step. */
const PAUSE = 50;
/** A page that stopped reading, such as one in a sleeping tab, is cut off and starts over. */
const BACKLOG_LIMIT = 16 * 1024 * 1024;
/** How often an open page hears that this Mac is still there. */
const BEAT = 15_000;
/** For how many pages the app remembers which thread they have open, and for how long after their connection has ended. */
const PAGES = 200, KEEP = 10 * 60_000;
/** How many taps it remembers. */
const TAPS = 500;
/** How many second roads may wait for their sign-in at once, how many a device can have open, and how long one stays without a sign-in or a request. */
const STRANGERS = 10, OPEN = 10, PATIENCE = 5000;

/** An answer other than success. The text is for the page's log and says nothing private. */
class Failure extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** What a browser has to call this app at one of its doors. */
export type Address = { host: string; origin: string };
/** Tailscale Serve passes on whatever a sender wrote as the address, so phones get a port of their own. Null closes it. */
export type PhoneDoor = { port: number; address: () => Address | null;
  /** Whether phones can get here, and how to make sure they can. Only a tap on "Add a phone" does that. */
  reach: () => Reach; publish: () => Promise<Reach> };
/** Who asks, once that's known. */
type Asker = { door: Door; token: string; id: string };

/** Serves the page and its data on this Mac only. Tailscale brings phones to a second port, with its own address and sign-ins. */
export class Web {
  #link: Link;
  #store: Store;
  #answers: Answers;
  #picks: ModelPicks;
  #instructions: Instructions;
  #setups: Setups;
  #teamSetups: TeamSetups;
  #teamCare: TeamCare;
  #teams: Teams;
  #teamView: TeamView;
  #teamBoard: TeamBoard;
  #teamAnswers: TeamAnswers;
  #talks: Talks;
  #screen: Screen;
  #view: View;
  #port: number;
  #now: () => number;
  #server: Server;
  #address = "";
  #phone: PhoneDoor | undefined;
  #phoneServer: Server | null = null;
  /** The port phones are led to, or null while it isn't open. */
  phonePort: number | null = null;
  #push: Push;
  #alerts: Alerts;
  readonly codes = new Codes();
  /** How many pages are getting a code for a phone right now. Its address has to stay until they have it. */
  adding = 0;
  /** The open live feeds, with the device each belongs to. */
  /** What can't be shown right now and was said to be so. */
  #oddOnes = new Set<string>();
  /** How the last taps went, by their own IDs. */
  #taps = new Map<string, Promise<void>>();
  /** The number of the latest tap on each card, by page. */
  #latest = new Map<string, number>();
  #feeds = new Map<ServerResponse, { id: string; page: string | null; changed: () => void }>();
  /** The second roads that are open, with the device each belongs to, or null before its sign-in, and the address that Tailscale gives for whoever opened it. */
  #roads = new Map<Duplex, { device: string | null; sender: string; refuse(): void }>();
  /** The linked thread each page has open, by its device and its own ID, the latest last. */
  #threads = new Map<string, { projectId: string; linkId: number }>();
  /** The pages that have lost their connection. Each keeps its thread for a while. */
  #lost = new Map<string, NodeJS.Timeout>();
  #keep: number;
  #log: (line: string) => void;
  #patience: number;
  /** Goes up when the list of devices changes, so a page that shows it asks again. */
  #devicesAt = 0;
  #beat: number;
  /** Which version of the files this app runs. */
  build = build();

  constructor({ link, store, answers, picks, instructions, setups, teamSetups, teams, teamCare, teamView, teamBoard, teamAnswers, talks, push, alerts, view, unheard, coord, port, phone, now = Date.now, beat = BEAT, keep = KEEP, patience = PATIENCE, log = () => {} }: { patience?: number; log?: (line: string) => void; keep?: number; link: Link; store: Store; answers: Answers; picks: ModelPicks; instructions: Instructions; setups: Setups; teamSetups: TeamSetups; teams: Teams; teamCare: TeamCare; teamView: TeamView; teamBoard: TeamBoard; teamAnswers: TeamAnswers; talks: Talks; push: Push; alerts: Alerts; view: View; unheard: (page: Page, projectId: string | null) => string[]; coord: string; port: number; phone?: PhoneDoor; now?: () => number; beat?: number }) {
    this.#link = link;
    this.#store = store;
    this.#answers = answers;
    this.#picks = picks;
    this.#instructions = instructions;
    this.#setups = setups;
    this.#teamSetups = teamSetups;
    this.#teams = teams;
    this.#teamCare = teamCare;
    this.#teamView = teamView;
    this.#teamBoard = teamBoard;
    this.#teamAnswers = teamAnswers;
    this.#talks = talks;
    this.#push = push;
    this.#alerts = alerts;
    this.#screen = new Screen({ store, coord, environment: () => link.environmentId, unheard });
    this.#view = view;
    this.#port = port;
    this.#now = now;
    this.#beat = beat;
    this.#keep = keep;
    this.#log = log;
    this.#patience = patience;
    this.#link.setMaxListeners(100);
    this.#phone = phone;
    this.#server = this.#serve("mac");
    store.devices.on("change", () => this.onDevices());
    store.devices.on("out", (id) => { for (const [feed, device] of this.#feeds) if (device.id === id) feed.destroy(); });
    store.devices.on("out", (id) => { for (const { device, refuse } of [...this.#roads.values()]) if (device === id) refuse(); });
  }

  /** The list of devices changed, or how phones get here, or a code ended. A page that shows it asks again. */
  onDevices() {
    this.#devicesAt++;
    for (const { changed } of this.#feeds.values()) changed();
  }

  async listen(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once("error", reject).listen(this.#port, "127.0.0.1", () => resolve());
    });
    this.#address = `127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return `http://${this.#address}`;
  }

  #serve(door: Door) {
    return createServer((req, res) => { this.#answer(door, req, res).catch((error) => fail(res, error)); });
  }

  /** Opens the port that Tailscale leads phones to. False if another program has it. */
  async openPhone(): Promise<boolean> {
    if (this.phonePort !== null) return true;
    const server = this.#serve("phone").on("upgrade", (req, socket, head) => this.#road(req, socket, head)), { port } = this.#phone!;
    if (!(await new Promise((resolve) => server.once("error", () => resolve(false)).listen(port, "127.0.0.1", () => resolve(true))))) return false;
    this.#phoneServer = server;
    this.phonePort = (server.address() as AddressInfo).port;
    return true;
  }
  async closePhone() {
    const server = this.#phoneServer;
    this.#phoneServer = this.phonePort = null;
    for (const socket of this.#roads.keys()) socket.destroy();
    if (server) await shut(server);
  }

  /** A link that signs one browser in. The code follows the #, so it's never sent as part of an address. */
  signInLink(): string {
    return `http://${this.#address}/#${this.codes.make("mac", this.#now()).code}`;
  }

  /** The same for a phone, with 8 digits in case the link doesn't make it to the home screen. Null while phones can't get here. */
  phoneCode(): { link: string; digits: string; ends: number } | null {
    const address = this.phonePort === null ? null : this.#phone!.address();
    if (address === null) return null;
    const { code, digits, ends } = this.codes.make("phone", this.#now());
    return { link: `${address.origin}/#${code}`, digits: digits!, ends };
  }

  async close() {
    await Promise.all([this.closePhone(), ...(this.#server.listening ? [shut(this.#server)] : [])]);
  }

  /** The address that was asked, if it's the right one. */
  #checked(door: Door, { headers }: IncomingMessage): Address {
    // The exact address, so a website that points its own name at this Mac gets nothing.
    const address = door === "mac" ? { host: this.#address, origin: `http://${this.#address}` } : this.#phone!.address();
    if (address === null || headers.host !== address.host) throw new Failure(403, "wrong address");
    if (headers.origin !== undefined && headers.origin !== address.origin) throw new Failure(403, "wrong origin");
    // Tailscale marks what comes from the public internet, and nothing may.
    if (headers["tailscale-funnel-request"] !== undefined) throw new Failure(403, "not from the internet");
    return address;
  }
  /** The signed-in device that a key belongs to. */
  #deviceOf(door: Door, token: unknown, agent: string) {
    return typeof token === "string" ? this.#store.devices.use(hash(token), door, agent, this.#now()) : null;
  }

  /** Opens the second road for a phone's page. What comes on it goes through `#answer` like everything else. */
  #road(req: IncomingMessage, socket: Duplex, head: Buffer) {
    socket.on("error", () => {});
    const { host, origin, upgrade, "x-forwarded-for": sender = "", "user-agent": agent = "", "sec-websocket-key": key, "sec-websocket-version": version } = req.headers;
    try {
      this.#checked("phone", req);
      if (origin === undefined) throw new Failure(403, "wrong origin"); // a browser always says it here, also for another website, and lets that one connect
      if (req.url !== "/api/road") throw new Failure(404, "not found");
      if (req.method !== "GET" || upgrade?.toLowerCase() !== "websocket" || version !== "13" || !/^[\w+/]{22}==$/.test(key ?? "")) throw new Failure(400, "bad request");
    } catch (error) {
      const [status, message] = error instanceof Failure ? [error.status, error.message] : [500, "failed"];
      return void socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy()); // Node no longer looks after it
    }
    /** The oldest makes room, so nobody is kept out by those that were left behind or say nothing. Of those without a sign-in it's one of whoever has the most, so nobody pushes out anyone else by opening many. */
    const roomFor = (device: string | null, most: number) => {
      const same = [...this.#roads].filter(([, one]) => one.device === device);
      if (same.length < most) return;
      const bySender = [...Map.groupBy(same, ([, one]) => one.sender).values()], [[oldest]] = device === null ? bySender.reduce((most, one) => (one.length > most.length ? one : most)) : same;
      this.#roads.delete(oldest);
      oldest.destroy();
    };
    roomFor(null, STRANGERS);
    const mine = { device: null as string | null, sender, refuse() {} };
    this.#roads.set(socket, mine);
    socket.on("close", () => this.#roads.delete(socket));
    mine.refuse = road(socket, head, {
      key: key!, port: this.phonePort!, headers: { host, origin, "user-agent": agent }, patience: this.#patience,
      enter: (token) => {
        const device = this.#deviceOf("phone", token, agent);
        if (device === null) return false;
        roomFor(device.id, OPEN);
        this.#roads.delete(socket); // so that the latest stands last
        mine.device = device.id;
        this.#roads.set(socket, mine);
        return true;
      },
    }).refuse;
  }

  async #answer(door: Door, req: IncomingMessage, res: ServerResponse) {
    for (const [name, value] of Object.entries(HEADERS)) res.setHeader(name, value);
    const address = this.#checked(door, req);

    const [path, query = ""] = req.url!.split("?");
    if (!path.startsWith("/api/")) return this.#file(door, req, res, path);
    if (path === "/api/signin" && req.method === "POST") return this.#signIn(door, req, res);
    const token = req.headers["x-page-token"], agent = req.headers["user-agent"] ?? "", device = this.#deviceOf(door, token, agent);
    if (device === null) throw new Failure(401, "not signed in");
    const asker: Asker = { door, token: token as string, id: device.id }, page = isId(req.headers["x-page"]) ? `${device.id} ${req.headers["x-page"]}` : null;
    if (path === "/api/live" && req.method === "GET") return this.#live(res, asker, agent, page, door === "phone" && /\bgzip\b/.test(String(req.headers["accept-encoding"])));
    if (path === "/api/devices" || path.startsWith("/api/devices/")) return this.#devices(req, res, path, asker);
    if (path === "/api/alerts" && req.method === "GET") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ open: this.#alerts.open(device.id) }));
    if (path === "/api/here" && req.method === "POST") {
      const { page, view, project, active, asks = [], open = null } = await readBody(req);
      if (!Array.isArray(asks) || asks.length > 500 || !asks.every((one) => typeof one === "string" && one.length <= 200)) throw new Failure(400, "bad request");
      if (!isId(page) || typeof view !== "string" || view.length > 20 || (project !== null && !isShort(project)) || (open !== null && !isShort(open)) || typeof active !== "boolean") throw new Failure(400, "bad request");
      this.#alerts.here(device.id, { page, view, project, active, asks, open });
      return void res.writeHead(204).end();
    }
    // A phone was back in someone's hand and has the news. Only how long that took goes in the log, to know whether the way there is quick enough.
    if (path === "/api/back" && req.method === "POST" && door === "phone") {
      const { away, took, vain = null, second } = await readBody(req), isTime = (ms: unknown): ms is number => Number.isFinite(ms) && (ms as number) >= 0 && (ms as number) < 1e10;
      if (!isTime(away) || !isTime(took) || (vain !== null && !isTime(vain))) throw new Failure(400, "bad request");
      const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
      this.#log(`A phone was back after ${Math.round(away / 1000)} s, and had the news after ${s(took)}${second === true ? " on the second way" : ""}.${vain === null ? "" : ` Before that it was put away again after ${s(vain)} without them.`}`);
      return void res.writeHead(204).end();
    }
    // The page shows no linked thread any more. That's for no project, so it can also leave one that was archived or taken off the list.
    if (path === "/api/leave" && req.method === "POST") {
      await readBody(req);
      if (page !== null) this.#leave(page);
      for (const { changed } of this.#feeds.values()) changed();
      return void res.writeHead(204).end();
    }
    if (path.startsWith("/api/alerts/")) return this.#turnAlerts(req, res, path, asker, address.origin);
    if (path === "/api/phone" && req.method === "POST") return this.#add(req, res, asker);

    // Someone looks at the models, so T3 is asked what it offers now. The live feed brings what's new.
    if (path === "/api/models" && req.method === "POST") {
      await readBody(req);
      await this.#link.askCatalog();
      return void res.writeHead(204).end();
    }
    if (path === "/api/new" && req.method === "POST") return this.#new(res, await readBody(req));
    if (path === "/api/new/folders" && req.method === "GET") return json(res, this.#teamSetups.folders());
    if (path === "/api/new/look" && req.method === "POST") {
      const { folder } = await readBody(req);
      if (typeof folder !== "string" || folder.length > 2000) throw new Failure(400, "bad folder");
      return json(res, await this.#teamSetups.look(folder));
    }
    if (path === "/api/new/team" && req.method === "POST") {
      const { id, name, goal, folder, mark } = await readBody(req);
      if (!isId(id) || [name, goal, folder, mark].some((text) => typeof text !== "string")) throw new Failure(400, "bad project");
      await this.#teamSetups.begin({ id, name, goal, folder, mark });
      return void res.writeHead(204).end();
    }
    if (path === "/api/new/again" && req.method === "POST") {
      const id = String((await readBody(req)).id);
      this.#setups.again(id);
      this.#teamSetups.again(id);
      return void res.writeHead(204).end();
    }
    if (path === "/api/new/off" && req.method === "POST") {
      const id = String((await readBody(req)).id);
      if (!this.#setups.takeOff(id) && !this.#teamSetups.takeOff(id)) throw new Failure(410, "not there any more");
      return void res.writeHead(204).end();
    }
    if ((path === "/api/t3/connect" || path === "/api/t3/disconnect") && req.method === "POST") {
      await readBody(req);
      this.#teamCare.connect(path === "/api/t3/connect");
      return void res.writeHead(204).end();
    }
    if (path.startsWith("/api/pages/")) return this.#page(req, res, path, new URLSearchParams(query));
    const [, teamId, does] = /^\/api\/teams\/([^/]+)\/(\w+)$/.exec(path) ?? [];
    if (teamId !== undefined) {
      this.#isHere(teamId, does);
      if (req.method === "POST" && does === "github" && this.#store.teams().some((team) => team.id === teamId)) return json(res, await this.#teamCare.github(teamId));
      const board = (does === "board" && req.method === "GET") || (does === "post" && req.method === "POST");
      if (board && this.#store.teams().some((team) => team.id === teamId)) return json(res, does === "board" ? await this.#boardOf(teamId, new URLSearchParams(query)) : await this.#write(teamId, await readBody(req)));
      if (req.method !== "POST" || !Object.hasOwn(this.#teamActions, does) || !this.#store.teams().some((team) => team.id === teamId)) throw new Failure(404, "not found");
      const body = await readBody(req);
      await this.#once(teamId, body, page, () => this.#teamActions[does](teamId, body));
      return void res.writeHead(204).end();
    }
    const [, id, action] = /^\/api\/projects\/([^/]+)\/(\w+)$/.exec(path) ?? [];
    if (id === undefined || !this.#store.projects().some((project) => project.id === id)) throw new Failure(404, "not found");
    this.#isHere(id, action);
    if (req.method === "GET" && action === "picture") return this.#picture(res, id, new URLSearchParams(query).get("path") ?? "");
    if (req.method === "GET" && action === "sent") return this.#sent(res, id, new URLSearchParams(query));
    if (req.method === "POST" && action === "upload") return this.#upload(req, res, id, new URLSearchParams(query));
    const act = this.#actions[action];
    if (req.method !== "POST" || act === undefined || !Object.hasOwn(this.#actions, action)) throw new Failure(404, "not found");
    const body = await readBody(req);
    await this.#once(id, body, page, () => act(id, body, page));
    res.writeHead(204).end();
  }

  /**
   * Does what a tap says one time, however often it comes. Each has an ID of its own, and the same one again gets the same answer. One that was lost on
   * the way can come after a later tap on the same card, such as Undo. The page counts its taps (`nth`), so that one does nothing any more.
   */
  #once(to: string, { once, about, nth }: { once?: unknown; about?: unknown; nth?: unknown }, page: string | null, act: () => Promise<void>): Promise<void> {
    if (!isId(once)) return act();
    const key = `${to} ${once}`, before = this.#taps.get(key);
    if (before) return before;
    if (page !== null && isShort(about) && Number.isSafeInteger(nth)) {
      const card = `${page} ${to} ${about}`;
      if ((this.#latest.get(card) ?? 0) > (nth as number)) throw new Failure(410, "a later tap was here first");
      this.#latest.delete(card); // so that the latest stands last
      this.#latest.set(card, nth as number);
      if (this.#latest.size > TAPS) this.#latest.delete(this.#latest.keys().next().value!);
    }
    const done = act();
    this.#taps.set(key, done);
    if (this.#taps.size > TAPS) this.#taps.delete(this.#taps.keys().next().value!);
    return done;
  }

  /** An archived project can only be brought back, also by a page that hasn't heard of it yet. */
  #isHere(id: string, does: string) {
    if (does !== "archive" && does !== "back" && this.#store.isArchived(id)) throw new Failure(410, "archived");
  }
  /** One that's still being made has no place in the list yet that it could come back to. */
  #isMade(id: string) {
    if ([...this.#store.pages.setups(), ...this.#store.teamSetups()].some((setup) => setup.id === id)) throw new Failure(409, "still being made");
  }

  /** Notes when the user pressed Send for a message. */
  #sending(to: string, id: string, at: number) {
    try { this.#store.board.sending(to, id, at); } catch {} // a locked database mustn't keep the message here
  }

  #actions: Record<string, (projectId: string, body: any, page: string | null) => Promise<void>> = {
    /** Its threads go on by themselves. The app has no way to stop them, and starts nothing there until it's back. */
    archive: async (projectId) => {
      this.#isMade(projectId);
      this.#store.archive(projectId);
    },
    back: async (projectId, { undone }) => this.#store.bringBack(projectId, { undone: undone === true }),
    /** `waited` is how long ago the user pressed Send, in milliseconds. Their files go first, and that can take a while. `saw` is the last news their page had then. */
    send: async (projectId, { id, text, about = null, files = [], waited = 0, saw }) => {
      if (!Array.isArray(files) || !files.every(isId) || new Set(files).size < files.length) throw new Failure(400, "bad files");
      if (files.length > MOST) throw new Failure(413, "too many files");
      if (!isId(id) || typeof text !== "string" || (text.trim() === "" && files.length === 0) || (about !== null && typeof about !== "string") || !Number.isSafeInteger(waited) || waited < 0) throw new Failure(400, "bad message");
      const pressed = tapped(saw, Date.now() - waited), title = about === null ? null : this.#view.titleOf(this.#project(projectId), about);
      if (title === undefined) throw new Failure(410, "not there any more");
      const said = text.trim() === "" ? "" : text, all = title === null ? said || ONLY_FILES : `About ${title}:${said && ` ${said}`}`;
      if (all.length > TEXT_LIMIT) throw new Failure(413, "too long");
      this.#sending(projectId, id, pressed);
      await this.#picks.settled(projectId);
      await this.#link.send(projectId, { id, text: all, files });
    },
    /** Another model or effort for the coordinator, from its next reply on. Only a tap on the page gets here, and `coord` has no way to. */
    model: async (projectId, body) => {
      const result = this.#picks.tap(projectId, pickIn(body));
      if (result === "changed") throw new Failure(409, "it has another model now");
      if (result === "gone") throw new Failure(410, "not offered any more");
      if (result === "away") throw new Failure(503, "T3 is away");
    },
    /** The user took a file off a message they haven't sent. */
    drop: async (projectId, { file }) => {
      if (!isId(file)) throw new Failure(400, "bad file");
      await this.#link.gate.takeOff(projectId, file);
    },
    answer: async (projectId, { card, pick, saw }) => {
      if (typeof card !== "string" || !Number.isInteger(pick)) throw new Failure(400, "bad answer");
      const result = card.startsWith("s") ? this.#instructions.tap(projectId, card, pick) : this.#answers.tap(projectId, card, pick, tapped(saw, Infinity));
      if (result === "other") throw new Failure(409, "already answered");
      if (result === "changed") throw new Failure(410, "not there any more");
    },
    undo: async (projectId, { id }) => {
      if (typeof id !== "string") throw new Failure(400, "bad answer");
      if (!(/^s\d+$/.test(id) ? this.#instructions.undo(projectId, id) : this.#answers.undo(projectId, id))) throw new Failure(410, "already sent");
    },
    task: async (projectId, { key, title }) => {
      if (!isId(key) || typeof title !== "string") throw new Failure(400, "bad task");
      this.#store.board.addTask(projectId, { title, byUser: true }, `${projectId} ${key}`);
    },
    /** The message has an ID of this task as it was on the screen, so a second tap or try sends nothing new. */
    start: async (projectId, { task, revision }) => {
      const { board } = this.#store, found = board.tasks(projectId).find((entry) => `t${entry.id}` === task);
      const started = found?.startedAt != null && found.revision === revision + 1;
      if (started) return;
      if (!found || found.state !== "todo" || found.revision !== revision) throw new Failure(410, "not there any more");
      await this.#picks.settled(projectId);
      try {
        await this.#link.send(projectId, { id: `start-${found.id}-${revision}`, text: `Start “${found.title}”.` });
      } catch (error) {
        if (error instanceof Declined) board.notStarted(projectId, found.id, revision);
        throw error;
      }
      board.startTask(projectId, found.id, revision, this.#now());
    },
    /** The page gets this thread's conversation from now on, and no longer that of the one it had open before. */
    open: async (projectId, { thread }, page) => {
      const linkId = linkOf(thread);
      this.#link.open(projectId, linkId);
      if (page === null) return;
      this.#leave(page, { projectId, linkId });
      this.#idle(page); // it may have gone before this came
      while (this.#threads.size > PAGES) this.#leave(this.#threads.keys().next().value!);
      for (const { changed } of this.#feeds.values()) changed();
    },
    /** What the user wrote on a thread's page. It goes there as theirs, and an answer to what the thread asks goes only through its card. */
    write: async (projectId, { id, thread, text, saw }) => {
      if (!isId(id) || typeof text !== "string" || text.trim() === "") throw new Failure(400, "bad message");
      if (text.length > TEXT_LIMIT) throw new Failure(413, "too long");
      const linkId = linkOf(thread), { written } = this.#store, link = this.#link, messageId = writtenId(projectId, linkId, id), isNew = written.begin({ id: messageId, projectId, linkId, text });
      this.#sending(`${projectId}:h${linkId}`, id, tapped(saw, Date.now()));
      try {
        // T3 may have it already, whatever the thread has asked since.
        if (!link.has(projectId, linkId, messageId)) await link.write(projectId, linkId, { id, text });
      } catch (error) {
        if (isNew && (error instanceof NotAllowed || error instanceof Unwritable)) written.drop(messageId);
        throw error;
      }
      written.arrived(messageId);
    },
    /** Only the turn the page was showing. If another has started since, it goes on. */
    stop: async (projectId, { runId }) => {
      const current = this.#link.chat(projectId).runId;
      if (current !== null && current === runId) await this.#link.stopTurn(projectId, current);
    },
    resume: (projectId) => this.#link.resume(projectId),
    /** Earlier messages, of the coordinator's chat or of one of its threads. */
    older: (projectId, { thread = null }) => this.#link.older(projectId, thread === null ? null : linkOf(thread)),
    seen: async (projectId, { at }) => {
      if (typeof at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(at) || Number.isNaN(Date.parse(at))) throw new Failure(400, "bad time");
      this.#alerts.visited(projectId, at);
      await this.#link.seen(projectId, at);
    },
  };

  /** A team's board, or one thread of it. It's read when a page shows it, and not before. */
  async #boardOf(teamId: string, query: URLSearchParams): Promise<object> {
    const thread = query.get("thread"), most = Math.min(300, Math.max(1, Math.floor(Number(query.get("most"))) || 50));
    if (thread !== null && !isShort(thread)) throw new Failure(400, "bad thread");
    const said = await (thread === null ? this.#teams.board(teamId, { most }) : this.#teams.board(teamId, { thread, most }));
    if (typeof said === "string") throw said === "gone" ? new Failure(410, "not there any more") : new Failure(502, "can't be read");
    return "threads" in said ? this.#teamBoard.threads(said) : this.#teamBoard.thread(said);
  }
  /** What the user wrote on a team's board, in a thread or as a new one. It goes there as theirs and never approves anything, whatever it says. Gives the thread it's in, if that can be told. */
  async #write(teamId: string, { id, thread = null, text }: any): Promise<{ thread: string | null }> {
    if (!isId(id) || (thread !== null && !isShort(thread)) || typeof text !== "string" || text.trim() === "") throw new Failure(400, "bad message");
    if (text.length > TEAM_LIMIT) throw new Failure(413, "too long");
    taken(await this.#teams.call(teamId, "write", { text, ...(thread !== null && { thread }), of: this.#teams.of(teamId).team?.self, once: id }));
    if (thread !== null) return { thread };
    const made = await this.#teams.board(teamId, { once: id });
    return { thread: typeof made === "string" ? null : made.id };
  }

  #teamActions: Record<string, (teamId: string, body: any) => Promise<void>> = {
    /** What the user wrote. `about` is the card it's for, or `goal:` with the goal it comes after and the team that has it, for a team whose program takes no goal with a plan. It never approves anything, whatever it says. */
    say: async (teamId, { id, agent, text, about = null, saw }) => {
      const ask = askOf(String(about)), [, goal, self] = /^goal:(\d{1,15})-([0-9a-f]{16})$/.exec(String(about)) ?? [], of = this.#teams.of(teamId).team?.self;
      if (!isId(id) || !isShort(agent) || typeof text !== "string" || text.trim() === "" || (about !== null && !ask && goal === undefined)) throw new Failure(400, "bad message");
      if (text.length > TEAM_LIMIT) throw new Failure(413, "too long");
      if (ask && this.#teamAnswers.taken(teamId).includes(about)) throw new Failure(410, "dealt with elsewhere");
      this.#sending(teamId, id, tapped(saw, Date.now()));
      // A page from before a plan could bring its goal still offers to set one. The team takes the same words as a wish.
      const sets = goal !== undefined && this.#teams.of(teamId).brings === false;
      const reply = await (ask ? this.#teams.call(teamId, "answer", { ...ask, text, yes: false, of, reads: true, once: id })
        : sets ? this.#teams.call(teamId, "goal", { text, after: Number(goal), of: self, reads: true, once: id })
        : this.#teams.call(teamId, "tell", { agent, text, of: self ?? of, reads: true, once: id }));
      taken(reply);
    },
    answer: async (teamId, { card, pick, saw, says = null }) => {
      if (typeof card !== "string" || !Number.isInteger(pick) || (says !== null && typeof says !== "string")) throw new Failure(400, "bad answer");
      const result = this.#teamAnswers.tap(teamId, card, pick, tapped(saw, Infinity), says);
      if (result === "other") throw new Failure(409, "already answered");
      if (result === "down") throw new Failure(409, "stopped");
      if (result === "old") throw new Failure(409, "old");
      if (result === "changed") throw new Failure(410, "not there any more");
    },
    undo: async (teamId, { id }) => {
      if (typeof id !== "string" || !this.#teamAnswers.undo(teamId, id)) throw new Failure(410, "already sent");
    },
    /** Its program is started or stopped after this answer. How that goes is in the live feed, for every window. `of` is the team that was on the page. */
    start: async (teamId, { of }) => this.#teamCare.turn(teamId, "up", of),
    stop: async (teamId, { of }) => this.#teamCare.turn(teamId, "down", of),
    /** One that runs is stopped first, after this answer. The live feed says how that goes, and it moves only once the team is off. */
    archive: async (teamId, { of }) => {
      this.#isMade(teamId);
      await this.#teamCare.putAway(teamId, of, () => this.#store.archive(teamId));
    },
    /** It's as it was left, so it doesn't start. */
    back: async (teamId, { undone }) => this.#store.bringBack(teamId, { undone: undone === true }),
    pause: async (teamId, { of }) => this.#teamCare.pause(teamId, true, of),
    resume: async (teamId, { of }) => this.#teamCare.pause(teamId, false, of),
    set: async (teamId, what) => this.#teamCare.set(teamId, what),
    /** Only one that isn't there any more. */
    off: async (teamId) => {
      const { name } = this.#store.teams().find((team) => team.id === teamId)!;
      if (this.#teams.of(teamId).problem !== "gone") throw new Failure(409, "still there");
      this.#store.removeTeam(name);
    },
    open: async (teamId, { agent }) => this.#talks.open(teamId, String(agent)),
    older: async (teamId, { agent }) => this.#talks.older(teamId, String(agent)),
  };

  /** The models for a new coordinator, and the one it gets if the user picks nothing else. */
  #offers() {
    const { catalog } = this.#link, usual = this.#setups.usual(), shown = usual && shownOf(catalog, usual);
    return { groups: groupsOf(catalog, null), usual: shown && { provider: shown.provider, model: shown.model, label: shown.label, effort: shown.effort } };
  }
  /** Only what the user typed is taken from the page, and which model they picked, if they did. All else about how the coordinator runs is decided by the app. */
  async #new(res: ServerResponse, { id, name, purpose, folder, model = null }: any) {
    if (!isId(id) || [name, purpose, folder].some((text) => typeof text !== "string")) throw new Failure(400, "bad project");
    this.#setups.begin({ id, name, purpose, folder, model: model && pickIn(model) });
    res.writeHead(204).end();
  }

  /** Reads and changes a page of instructions. Nothing but a signed-in page gets here, and `coord` has no way to. */
  async #page(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams) {
    const [, name, id, action] = /^\/api\/pages\/(?:(ways|checklists|project\/([^/]+)|fixed)|blocks)(?:\/(save|restore|keep|back|follow|compare))?$/.exec(path) ?? [];
    const answer = (value: object | null) => { if (value === null) throw new Failure(404, "not found"); res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value)); };
    if (path === "/api/pages/blocks" && req.method === "POST") {
      const { body } = await readBody(req);
      if (typeof body !== "string") throw new Failure(400, "bad text");
      return answer({ blocks: blocks(body) });
    }
    if (name === "fixed" && req.method === "GET" && action === undefined) return answer(this.#screen.fixed(query.get("project")));
    const page = (id === undefined ? name : "project") as Page, projectId = id === undefined ? null : decodeURIComponent(id);
    if (name === undefined || name === "fixed" || !this.#screen.feed().some((entry) => entry.page === page && entry.project === projectId)) throw new Failure(404, "not found");
    if (req.method === "GET" && action === undefined) return answer(query.has("version") ? this.#screen.version(page, projectId, Number(query.get("version"))) : this.#screen.page(page, projectId));
    if (req.method !== "POST" || action === undefined) throw new Failure(404, "not found");

    const given = await readBody(req), { base, body, version, outside, which } = given, called = typeof given.name === "string" && page === "project" ? given.name : undefined;
    const number = (value: unknown) => { if (!Number.isInteger(value)) throw new Failure(400, "bad request"); return value as number; };
    const text = () => { if (typeof body !== "string") throw new Failure(400, "bad text"); return body; };
    const instructions = this.#instructions;
    if (action === "save") answer(instructions.save(page, projectId, { base: number(base), body: text(), name: called }));
    else if (action === "restore") answer(instructions.restore(page, projectId, { base: number(base), version: number(version) }));
    else if (action === "keep") {
      if (which !== "outside" && which !== "app") throw new Failure(400, "bad request");
      const open = this.#store.pages.outside().some((entry) => entry.id === outside && entry.page === page && (projectId === null || entry.projectId === projectId));
      if (!open) throw new Failure(410, "not there any more");
      answer(instructions.keep(number(outside), which, number(base)));
    } else if (action === "back") answer({ done: instructions.takeBack(page, projectId, { version: version === undefined ? undefined : number(version), outside: outside === undefined ? undefined : number(outside) }) });
    else if (action === "follow") {
      const next = instructions.follow(page, projectId, { base: number(base), body: text() });
      answer({ ...next, blocks: blocks(next.body) });
    } else answer({ changes: this.#screen.difference(page, projectId, text(), called ?? null) });
  }

  #project(id: string) {
    const project = this.#store.projects().find((entry) => entry.id === id);
    if (!project) throw new Failure(404, "not found");
    return project;
  }

  async #file(door: Door, req: IncomingMessage, res: ServerResponse, path: string) {
    if (req.method !== "GET" || !Object.hasOwn(FILES, path)) throw new Failure(404, "not found");
    let body: Buffer | string = await readFile(new URL(path === "/" ? "index.html" : path.slice(1), PAGE));
    if (NAMED.has(path)) body = body.toString().replaceAll("{{app}}", APP);
    if (path === "/") body = body.toString().replace("<html", `<html data-door="${door}" data-build="${this.build}"`);
    else if (path === "/sw.js") body = `const BUILD = "${this.build}", KEEP = ${JSON.stringify(door === "phone" ? KEPT : [])};\n${body}`;
    res.writeHead(200, { "content-type": FILES[path] }).end(body);
  }

  /**
   * A page that is signed in already, and says so with its token, stays the same device. The token it will have, it makes itself and sends along with
   * the code. So if the answer gets lost, it asks again and is known by that token. Anyone else with that code comes too late.
   */
  async #signIn(door: Door, req: IncomingMessage, res: ServerResponse) {
    // A page that a phone kept from an older version sends none.
    const { code, digits, token = randomBytes(32).toString("hex") } = await readBody(req), before = req.headers["x-page-token"], agent = req.headers["user-agent"] ?? "";
    if (typeof token !== "string" || !/^[\da-f]{64}$/.test(token)) throw new Failure(400, "bad token");
    const mine = hash(token), again = this.#store.devices.use(mine, door, agent, this.#now()) !== null;
    const open = this.codes.open(this.#now()), right = this.codes.take(door, { code, digits }, this.#now(), !again);
    // Too many wrong guesses end a code that the Mac may still show.
    if (!right && open && !this.codes.open(this.#now())) this.onDevices();
    if (!right && !again) throw new Failure(401, "this code has been used or is too old");
    if (right) this.#store.devices.add(mine, door, agent, this.#now(), again ? mine : typeof before === "string" ? hash(before) : undefined);
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token }));
  }

  /** A code for one more phone. Only the Mac gives one, so a lost phone can't let another one in. */
  async #add(req: IncomingMessage, res: ServerResponse, { door }: Asker) {
    if (door === "phone") throw new Failure(403, "only on the Mac");
    if (this.#phone === undefined) throw new Failure(404, "not found");
    await readBody(req);
    const answer = (value: object) => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    const before = this.#store.setting("httpsPort"), others = this.#store.devices.list(this.#now()).some((device) => device.door === "phone");
    this.adding++;
    try {
      const reach = await this.#phone.publish(), code = reach.state === "on" ? this.phoneCode() : null;
      if (code === null) return answer({ why: reach.state === "trouble" ? reach.why : "failed", port: this.#phone.port });
      answer({ squares: squares(code.link), digits: code.digits, ends: code.ends, came: this.codes.came, moved: others && before !== null && before !== this.#store.setting("httpsPort") });
    } finally {
      this.adding--;
    }
  }

  /** Each device turns alerts on and off for itself. With `again` the page only says what its browser has now. */
  async #turnAlerts(req: IncomingMessage, res: ServerResponse, path: string, { id }: Asker, origin: string) {
    if (req.method !== "POST" || !/\/(on|off)$/.test(path)) throw new Failure(404, "not found");
    const { subscription, again } = await readBody(req);
    if (path === "/api/alerts/off") {
      this.#store.devices.unsubscribe(id);
      return void res.writeHead(204).end();
    }
    if (path !== "/api/alerts/on") throw new Failure(404, "not found");
    if (again === true && !this.#push.has(id)) throw new Failure(409, "alerts are off");
    if (!this.#push.subscribe(id, subscription, origin)) throw new Failure(400, "not a push service");
    void this.#alerts.look(); // what comes up from now on is news
    const sent = again === true ? null : await this.#push.send(id, { topic: "on", title: APP, body: "Alerts are on.", open: "" });
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ sent }));
  }

  /** Who is signed in. The Mac can sign out anyone, a phone only itself, so a lost one can't lock the user out. */
  async #devices(req: IncomingMessage, res: ServerResponse, path: string, { door, id }: Asker) {
    const { devices } = this.#store;
    if (path === "/api/devices" && req.method === "GET") {
      const live = new Set([...this.#feeds.values()].map((feed) => feed.id));
      const list = devices.list(this.#now()).map((device) => ({ id: device.id, name: device.name, phone: device.door === "phone", usedAt: device.usedAt, here: device.id === id, live: live.has(device.id) }));
      return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ devices: list, alerts: this.#push.state(id), pushKey: this.#push.publicKey(), ...(door === "mac" && this.#phone ? { adding: this.codes.open(this.#now()), came: this.codes.came, ...reachOf(this.#phone) } : {}) }));
    }
    const asked = /^\/api\/devices(?:\/([\w-]+))?\/out$/.exec(path), which = asked?.[1];
    if (req.method !== "POST" || asked === null) throw new Failure(404, "not found");
    if (door === "phone" && which !== id) throw new Failure(403, "only on the Mac");
    await readBody(req);
    // Answered first, because signing out also cuts this page's own connections.
    res.writeHead(204).end();
    if (which === undefined) devices.outAll();
    else devices.out(which);
  }

  /** The teams on the list, each the same object as before if nothing about it is new. */
  #teamsNow() {
    const list = this.#store.teams();
    this.#teamView.keepOnly(list.map((team) => team.id));
    return list.flatMap((team) => {
      try {
        const shown = this.#teamView.of(team, this.#teams.of(team.id), this.#store.teamTaps(team.id), this.#teamCare.of(team.id));
        this.#oddOnes.delete(team.id);
        return [shown];
      } catch (error) {
        if (error instanceof NotAllowed) return []; // taken off the list just now
        // The alerts notice it too, and leave this team's to agent-team.
        this.#odd(team.id, "a team", error);
        return [this.#teamView.of(team, { ...UNREAD, ...this.#known(team.id), problem: "unreadable", team: null })];
      }
    });
  }
  #known(id: string) { try { return this.#teams.of(id); } catch { return {}; } }
  /** Says once why something can't be shown, until it can be again. Never what's in it: that's the user's. */
  #odd(id: string, what: string, error: unknown) {
    if (this.#oddOnes.has(id)) return;
    this.#oddOnes.add(id);
    console.error(`Couldn't show ${what}: ${traceOf(error)}`);
  }

  /** A page has another thread open now, or none. The one it had is let go if no other page has it. */
  #leave(page: string, next?: { projectId: string; linkId: number }) {
    const had = this.#threads.get(page), isHad = (one: typeof next) => one?.projectId === had?.projectId && one?.linkId === had?.linkId;
    if (had && !isHad(next) && ![...this.#threads].some(([other, one]) => other !== page && isHad(one))) {
      this.#link.shut(had.projectId, had.linkId);
      this.#view.forget(had.projectId, had.linkId);
    }
    this.#threads.delete(page);
    if (next) this.#threads.set(page, next);
  }
  /** A page without a connection keeps its thread for a while. If it can't be let go then, such as with a locked database, that's tried again. */
  #idle(page: string) {
    clearTimeout(this.#lost.get(page));
    this.#lost.delete(page);
    if (!this.#threads.has(page) || [...this.#feeds.values()].some((feed) => feed.page === page)) return;
    this.#lost.set(page, setTimeout(() => { try { this.#leave(page); } catch {} this.#idle(page); }, this.#keep).unref());
  }
  /** The linked thread that a page has open, or nothing. */
  #threadOf(page: string | null, away: Set<string>) {
    const open = page === null ? undefined : this.#threads.get(page);
    if (!open || away.has(open.projectId)) return [];
    try { return [this.#view.talk(open.projectId, open.linkId)].filter((talk) => talk !== null); } catch { return []; } // its project says what's wrong
  }
  /** The conversations that a page gets: with each team's coordinator, with whoever was opened, and with the linked thread that this page has open. */
  #talksNow(away: Set<string>, page: string | null) {
    return [...this.#threadOf(page, away), ...this.#store.teams().filter(({ id }) => !away.has(id)).flatMap(({ id }) => {
      let agents: string[] = [];
      try { agents = this.#talks.shown(id); } catch {} // off the list, or its team can't be read, which its page says
      return agents.flatMap((agent) => {
        try {
          const talk = this.#talks.of(id, agent);
          return talk ? [this.#teamView.talk(id, agent, talk)] : [];
        } catch (error) {
          return error instanceof NotAllowed ? [] : [{ id: `${id}/${agent}`, team: id, agent, loaded: false, lost: true, replying: false, hasOlder: false, t3: null, items: [] }];
        }
      });
    })];
  }

  /**
   * One JSON object per line. The first has everything, later ones only what changed since. An empty line only says that this Mac is there.
   * `packs`: a phone can be far away, and packed the first line takes a fraction of the time. Each line is packed by itself and sent at once. So how
   * small one gets never tells whoever only sees sizes on the way how much it's like what was there before.
   */
  #live(res: ServerResponse, { door, token, id }: Asker, agent: string, page: string | null, packs: boolean) {
    res.writeHead(200, { "content-type": "application/x-ndjson", ...(packs && { "content-encoding": "gzip" }) });
    const pack = packs ? createGzip().on("data", (part) => { if (!res.destroyed) res.write(part); }).on("error", () => res.destroy()) : null;
    const say = (line: string) => { if (pack) { pack.write(line); pack.flush(constants.Z_FULL_FLUSH); } else res.write(line); };
    const before = { top: "", teams: new Map<string, unknown>(), projects: news(), talks: news() };
    let timer: NodeJS.Timeout | null = null;

    const send = () => {
      timer = null;
      // The page connects again by itself, and gets everything anew.
      try { write(); } catch (error) { this.#odd("", "the page what's new", error); res.destroy(); }
    };
    const write = () => {
      // From before anything is read, so whatever came by then is in this line or in one before it.
      const at = Date.now();
      const { status, versionNote } = this.#link, away = this.#store.archived(), order = this.#store.projects();
      const everyone = order.flatMap((project) => {
        try {
          const shown = this.#view.of(project);
          this.#oddOnes.delete(project.id);
          return [shown];
        } catch (error) {
          // Another program may have taken it off the list just now.
          if (error instanceof NotAllowed) return [];
          this.#odd(project.id, "a project", error);
          return [unread(project)];
        }
      });
      const everyTeam = this.#teamsNow(), all = everyone.filter(({ id }) => !away.has(id)), teams = everyTeam.filter(({ id }) => !away.has(id));
      // Of an archived one the page gets only this. A face goes by the place among all, so nobody's changes.
      const archived = [...everyone.filter(({ id }) => away.has(id)).map(({ id, name, mood }) => ({ id, name, seat: order.findIndex((one) => one.id === id), team: false, state: UNSEEN[mood] })),
        ...everyTeam.filter(({ id }) => away.has(id)).map((team) => ({ id: team.id, name: team.name, seat: team.seat, team: true, state: restOf(team) }))];
      for (const id of before.teams.keys()) if (!teams.some((team) => team.id === id)) before.teams.delete(id);
      const newTeams = teams.filter((team) => before.teams.get(team.id) !== team);
      for (const team of newTeams) before.teams.set(team.id, team);
      const shown = this.#talksNow(away, page), talkIds = shown.map(({ id }) => id);
      const top = JSON.stringify({ build: this.build, status, versionNote, builtFor: BUILT_FOR, devices: this.#devicesAt, list: all.map((project) => project.id), order: order.map((project) => project.id), archived, teamList: teams.map((team) => team.id), talkList: talkIds, pages: this.#screen.feed(), folder: this.#setups.startsWith(), offers: this.#offers(),
        setups: [...this.#store.pages.setups().map(({ id, name, step, problem }) => ({ id, name, step, problem })), ...this.#store.teamSetups().map(({ id, name, step, problem }) => ({ id, name, step, problem, team: true, seat: teams.find((team) => team.id === id)?.seat ?? this.#store.nextSeat() }))], t3: this.#teamCare.t3() });
      const projects = before.projects(all), talks = before.talks(shown);
      if (top === before.top && projects.length === 0 && newTeams.length === 0 && talks.length === 0) return;
      before.top = top;
      this.#oddOnes.delete("");
      say(`${top.slice(0, -1)},"at":${at},"teams":${JSON.stringify(newTeams)},"projects":[${projects.join()}],"talks":[${talks.join()}]}\n`);
      if (res.writableLength + (pack?.writableLength ?? 0) > BACKLOG_LIMIT) res.destroy();
    };
    const changed = () => {
      timer ??= setTimeout(send, PAUSE);
    };
    this.#link.on("change", changed);
    this.#store.board.on("change", changed);
    this.#teams.on("change", changed);
    this.#talks.on("change", changed);
    this.#teamCare.on("change", changed);
    const leave = this.#teams.watch();
    this.#feeds.set(res, { id, page, changed });
    if (page !== null) this.#idle(page);
    // An open page counts as used, and ends with its sign-in.
    const beat = setInterval(() => {
      let known = true;
      try { known = this.#store.devices.use(hash(token), door, agent, this.#now()) !== null; } catch {} // a locked database can say so at the next one
      if (known) say("\n");
      else res.destroy();
    }, this.#beat).unref();
    res.on("close", () => {
      clearInterval(beat);
      pack?.destroy();
      this.#feeds.delete(res);
      if (page !== null) this.#idle(page);
      if (![...this.#feeds.values()].some((feed) => feed.id === id)) this.#alerts.gone(id); // one that only lost its connection says so again once it's back
      this.#link.off("change", changed);
      this.#store.board.off("change", changed);
      this.#teams.off("change", changed);
      this.#talks.off("change", changed);
      this.#teamCare.off("change", changed);
      leave();
      if (timer) clearTimeout(timer);
    });
    send();
  }

  /** A file for the next message goes straight on to T3. The page calls it by an ID of its own. */
  async #upload(req: IncomingMessage, res: ServerResponse, projectId: string, query: URLSearchParams) {
    const id = query.get("id"), name = query.get("name") ?? "", type = query.get("type") ?? "";
    if (!isId(id)) throw new Failure(400, "bad file");
    await receive(req, { picture: query.get("picture") === "1", name, type }, (file, body) => this.#link.gate.upload(projectId, id, file, body));
    if (res.destroyed) return this.#link.gate.drop(projectId, id); // the page left or took it off, and doesn't know that it's there
    res.writeHead(204).end();
  }

  /** A picture that was sent along with a message on the page. Its first bytes say what it is, so nothing else is ever passed on. */
  async #sent(res: ServerResponse, projectId: string, query: URLSearchParams) {
    const n = /^\d{1,3}$/.test(query.get("n") ?? "") ? Number(query.get("n")) : -1, body = await this.#link.picture(projectId, query.get("message") ?? "", n, LIMIT), type = body && kindOf(body);
    if (!body || !type) throw new Failure(404, "not found");
    res.writeHead(200, { "content-type": type, "content-length": body.length }).end(body);
  }

  async #picture(res: ServerResponse, projectId: string, path: string) {
    const shown = this.#view.pictures(this.#project(projectId));
    if (!shown.has(path)) throw new Failure(404, "not found");
    const picture = await openPicture(path, { shown, folders: await this.#link.gate.folders(projectId) });
    if (picture === null) throw new Failure(404, "not found");
    res.writeHead(200, { "content-type": picture.type, "content-length": picture.body.length }).end(picture.body);
  }
}

/** A team that nothing is known of. */
const UNREAD: Known = { run: null, problem: null, team: null, old: false, since: null, shares: false };
/** A project whose data makes no sense. The others go on, and it's tried again with each change. */
const unread = ({ id, name }: Project) => ({ model: null, models: [], context: null, id, name, t3: null, mood: "unsure" as const, loaded: false, refused: "unread" as const, runId: null, hasOlder: false, seenAt: null, replying: false, cards: [], settled: [], tasks: [], threads: [], items: [] });
/** How an archived one is, in the words of the group. Nothing there stands out, but whoever opens it sees who's held up. */
const UNSEEN = { needs: "Waits for you", working: "Still working", resting: "Resting", unsure: "Can’t be read" };
const restOf = ({ mood, state, off, asks, power }: ShownTeam) => (mood === "unsure" ? state : `${off ? state : power.sure ? "Running" : "Doesn’t answer"}${asks.length > 0 ? ", waits for you" : ""}`);
type Chatty = { id: string; items: { of: { id: string }; json: string }[] };
/** Tells what is new about conversations since the last time, as JSON. One that is all the same is left out. */
function news(): (all: Chatty[]) => string[] {
  const before = new Map<string, { about: Map<string, string>; order: string; items: Map<string, string> }>();
  return (all) => {
    // The page forgets one that isn't on the list, so if it comes back, the page needs all of it.
    for (const id of before.keys()) if (!all.some((one) => one.id === id)) before.delete(id);
    return all.flatMap(({ items, ...about }) => {
      const last = before.get(about.id) ?? { about: new Map<string, string>(), order: "", items: new Map<string, string>() };
      const order = JSON.stringify(items.map((item) => item.of.id));
      const now = { about: new Map(Object.entries(about).map(([name, value]) => [name, JSON.stringify(value)])), order, items: new Map(items.map((item) => [item.of.id, item.json])) };
      const changed = items.filter((item) => last.items.get(item.of.id) !== item.json);
      before.set(about.id, now);
      const fresh = [...now.about].filter(([name, json]) => last.about.get(name) !== json);
      if (fresh.length === 0 && order === last.order && changed.length === 0) return [];
      const parts = [`"id":${JSON.stringify(about.id)}`, ...fresh.filter(([name]) => name !== "id").map(([name, json]) => `"${name}":${json}`), `"items":[${changed.map((item) => item.json).join()}]`, ...(order === last.order ? [] : [`"order":${order}`])];
      return [`{${parts.join()}}`];
    });
  };
}

const shut = (server: Server) => new Promise((resolve) => {
  server.close(resolve);
  server.closeAllConnections();
});
/** "on", "off", or why phones can't get here. */
const reachOf = ({ reach, port }: PhoneDoor) => { const now = reach(); return { reach: now.state === "trouble" ? now.why : now.state, port }; };
/** Says why a team didn't take what the user said. */
function taken(reply: Reply) {
  if (reply.is === "down") throw new Failure(409, "stopped");
  if (reply.is === "old") throw new Failure(409, "old");
  if (reply.is === "unknown" || reply.is === "failed") throw new Failure(502, "the team didn't take it");
  if (reply.is === "refused") throw reply.gone ? new Failure(410, "dealt with elsewhere") : new Failure(409, "refused");
}
function pickIn({ provider, model, effort }: any): Choice {
  if (!isShort(provider) || typeof model !== "string" || model.length > 300 || (effort != null && !isShort(effort))) throw new Failure(400, "bad model");
  return { provider, model, ...(effort != null && { effort }) };
}
/** The link that the page calls `h7`. */
const linkOf = (thread: unknown) => Number(/^h(\d+)$/.exec(String(thread))?.[1] ?? NaN);
const isShort = (text: unknown): text is string => typeof text === "string" && text.length <= 100;
const isId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{8,64}$/.test(id);

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= BODY_LIMIT) chunks.push(chunk);
  }
  if (size > BODY_LIMIT) throw new Failure(413, "too long");
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    if (typeof body === "object" && body !== null && !Array.isArray(body)) return body;
  } catch {}
  throw new Failure(400, "bad request");
}

/**
 * When the user tapped, for what else came around then: they can't have known of anything later than the last news their page had. `saw` is
 * that news' own `at`, a time of this Mac, so neither the way here nor a phone's clock counts. It never makes a tap later than `came`,
 * and a page that doesn't say it, or says nonsense, gets `came`.
 */
const tapped = (saw: unknown, came: number): number => (Number.isSafeInteger(saw) && (saw as number) > 0 ? Math.min(saw as number, came) : came);
const json = (res: ServerResponse, body: unknown) => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));

function fail(res: ServerResponse, error: unknown) {
  if (res.headersSent) return res.destroy();
  const [status, message] =
    error instanceof Failure || error instanceof NotTaken ? [error.status, error.message]
    : error instanceof FilesGone ? [409, "the files are gone"]
    : error instanceof Unwritable ? [409, error.why]
    : error instanceof NotAllowed ? [404, "not found"]
    : error instanceof Changed ? [409, error.message]
    : error instanceof Problem ? [400, error.message]
    : [502, "T3 didn't take it"];
  const field = error instanceof Refusal ? { field: error.field } : {};
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: message, ...field }));
}
