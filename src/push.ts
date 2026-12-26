// Sends an alert to a browser through its push service: encrypted for that browser (RFC 8291) and signed with the app's own key
// (RFC 8292). The service sees neither the text nor the project. The form is the one that iOS shows and opens by itself.
import { createCipheriv, createECDH, createHash, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type ECDH, type KeyObject } from "node:crypto";
import type { Subscription } from "./devices.ts";
import type { Store } from "./store.ts";

/** Push services ask for a way to reach whoever runs this. It names nobody, because the app has no operator but its user. */
export const CONTACT = "mailto:coordinator-ui@example.com";
const HOUR = 3600_000, DAY = 24 * HOUR;
/** An alert older than this isn't worth showing any more. */
const KEPT_FOR = 12 * HOUR;
/** Services take 4,096 bytes with everything around it. */
const LIMIT = 3000;
/** After this many tries in a row that failed, or this long unused, a device doesn't count as reached. */
const FAILS = 3, UNUSED = 14 * DAY;

/** Too many tries in a row failed, or the very first one. */
const troubled = ({ okAt, failing }: { okAt: number | null; failing: number }) => failing >= (okAt === null ? 1 : FAILS);

export type Alert = {
  /** The same for a repeat, which then takes the place of the first one. */
  topic: string; title: string; body: string;
  /** Where a tap leads, after the address of the device's door. */
  open: string;
};

/** The push services of the browsers, and nothing else, so nobody can make this Mac call an address of theirs. */
export function allowed(endpoint: string): boolean {
  if (endpoint.length > 2000 || !URL.canParse(endpoint)) return false;
  const { protocol, port, username, password, hostname } = new URL(endpoint);
  return protocol === "https:" && port === "" && username === "" && password === "" && (hostname === "fcm.googleapis.com" || hostname === "updates.push.services.mozilla.com" || /^[a-z0-9.-]+\.(push\.apple\.com|notify\.windows\.com)$/.test(hostname));
}

/** `given` fixes what is otherwise random, for the example in the standard. */
export function encrypt(text: string, to: { p256dh: string; auth: string }, given: { salt?: Buffer; key?: ECDH } = {}): Buffer {
  const salt = given.salt ?? randomBytes(16), key = given.key ?? createECDH("prime256v1");
  if (!given.key) key.generateKeys();
  const theirs = Buffer.from(to.p256dh, "base64url"), ours = key.getPublicKey();
  const derive = (from: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", from, salt, info, length));
  const secret = derive(key.computeSecret(theirs), Buffer.from(to.auth, "base64url"), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const cipher = createCipheriv("aes-128-gcm", derive(secret, salt, "Content-Encoding: aes128gcm\0", 16), derive(secret, salt, "Content-Encoding: nonce\0", 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  // One record, and the 2 marks it as the last.
  return Buffer.concat([salt, size, Buffer.from([ours.length]), ours, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

export class Push {
  #store: Store;
  #post: typeof fetch;
  #now: () => number;
  #patience: number;
  #key: KeyObject;
  #public: string;
  /** One signed token per service, used for 12 hours. */
  #tokens = new Map<string, { token: string; until: number }>();

  constructor({ store, post, now = Date.now, patience = 10_000 }: { store: Store; post: typeof fetch; now?: () => number; patience?: number }) {
    this.#store = store;
    this.#post = post;
    this.#now = now;
    this.#patience = patience;
    let saved = store.setting("pushKey");
    if (saved === null) store.set("pushKey", (saved = JSON.stringify(generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" }))));
    const jwk = JSON.parse(saved);
    this.#key = createPrivateKey({ format: "jwk", key: jwk });
    this.#public = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]).toString("base64url");
  }

  /** What a browser asks for when alerts are turned on. */
  publicKey(): string { return this.#public; }

  /** Takes what the browser gave for this device. False if it isn't something the app would send to. */
  subscribe(deviceId: string, given: unknown, origin: string): boolean {
    const { endpoint, keys } = (given ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    if (typeof endpoint !== "string" || !allowed(endpoint) || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return false;
    if (Buffer.from(keys.auth, "base64url").length !== 16) return false;
    try {
      encrypt("", { p256dh: keys.p256dh, auth: keys.auth }); // only a real key works
    } catch {
      return false;
    }
    this.#store.devices.subscribe(deviceId, { endpoint, p256dh: keys.p256dh, auth: keys.auth, origin });
    return true;
  }

  has(deviceId: string): boolean { return this.#store.devices.subscription(deviceId) !== null; }

  /** For the page. "trouble": they're on, but don't get through. */
  state(deviceId: string): "on" | "off" | "trouble" {
    const found = this.#store.devices.subscription(deviceId);
    return found === null ? "off" : troubled(found) ? "trouble" : "on";
  }

  /** Whether an alert would arrive there and be noticed. T3 is only kept quiet while one phone is reached. */
  reaches(deviceId: string): boolean {
    const found = this.#store.devices.subscription(deviceId);
    return found !== null && found.okAt !== null && !troubled(found) && this.#now() - found.usedAt < UNUSED;
  }

  /** "gone": the browser doesn't take alerts any more, and the address is deleted. "later": it may work another time. */
  async send(deviceId: string, alert: Alert): Promise<"sent" | "gone" | "later"> {
    const to = this.#store.devices.subscription(deviceId);
    if (to === null) return "gone";
    const topic = topicOf(alert.topic);
    let status = 0;
    try {
      const answer = await this.#post(to.endpoint, {
        method: "POST", redirect: "manual", signal: AbortSignal.timeout(this.#patience), body: new Uint8Array(encrypt(textOf(alert, to, topic), to)),
        headers: { authorization: `vapid t=${this.#token(new URL(to.endpoint).origin)}, k=${this.#public}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", topic, urgency: "high", ttl: String(KEPT_FOR / 1000) },
      });
      status = answer.status;
      await answer.body?.cancel();
    } catch {} // what went wrong would name the address
    const done = status >= 200 && status < 300, busy = status === 0 || status === 429 || status >= 500;
    if (status === 404 || status === 410) this.#store.devices.unsubscribe(deviceId, to.endpoint);
    else {
      const before = this.state(deviceId);
      this.#store.devices.pushed(deviceId, to.endpoint, done ? { okAt: this.#now() } : { fails: busy ? 1 : FAILS });
      if (this.state(deviceId) !== before) this.#store.devices.emit("change");
    }
    return done ? "sent" : status === 404 || status === 410 ? "gone" : "later";
  }

  #token(aud: string): string {
    const now = this.#now(), known = this.#tokens.get(aud);
    if (known && known.until > now) return known.token;
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud, exp: Math.floor((now + 20 * HOUR) / 1000), sub: CONTACT })}`;
    const token = `${claims}.${sign("sha256", Buffer.from(claims), { key: this.#key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    this.#tokens.set(aud, { token, until: now + 12 * HOUR });
    return token;
  }
}

/** How an alert is called on the way and in the browser. Nobody can read a project or a request from it. */
export const topicOf = (topic: string) => createHash("sha256").update(topic).digest("base64url").slice(0, 32);

/** Cut to what fits, between two letters as a person sees them. */
function textOf({ title, body, open }: Alert, { origin }: Subscription, tag: string): string {
  const write = (body: string) => JSON.stringify({ web_push: 8030, notification: { title, body, navigate: `${origin}/${open}`, tag, lang: "en", dir: "auto" } });
  const all = write(body);
  if (Buffer.byteLength(all) <= LIMIT) return all;
  let cut = "", left = LIMIT - Buffer.byteLength(write("…"));
  for (const { segment } of new Intl.Segmenter("en").segment(body)) {
    left -= Buffer.byteLength(JSON.stringify(segment)) - 2;
    if (left < 0) break;
    cut += segment;
  }
  return write(`${cut}…`);
}
