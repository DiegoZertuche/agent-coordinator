import { createHash, createPrivateKey, generateKeyPairSync, randomUUID, sign, type JsonWebKey, type KeyObject } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { names } from "./copy.ts";
import { privateFolder } from "./store.ts";

const ACCESS_TOKEN = "urn:ietf:params:oauth:token-type:access_token";
const PAIRING_CODE = "urn:t3:params:oauth:token-type:environment-bootstrap";
export const SCOPES = ["orchestration:read", "orchestration:operate"];
export const PROTOCOL = "2";
const EARLY = 5 * 60_000;
const FILE = "t3-device.json";

/** T3 has ended this app's access. Only pairing again helps. */
export class SignedOut extends Error {}

type Saved = { key: JsonWebKey; token: string; expires: number };

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Shows T3 that a request comes from the holder of the key: one short signature per request. */
function proof(key: KeyObject, jwk: JsonWebKey, method: string, url: URL, token?: string): string {
  const { kty, crv, x, y } = jwk;
  const head = encode({ typ: "dpop+jwt", alg: "ES256", jwk: { kty, crv, x, y } });
  const body = encode({
    htm: method,
    htu: `${url.origin}${url.pathname}`,
    jti: randomUUID(),
    iat: Math.floor(Date.now() / 1000),
    ...(token === undefined ? {} : { ath: createHash("sha256").update(token).digest("base64url") }),
  });
  const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" });
  return `${head}.${body}.${signature.toString("base64url")}`;
}

/** Errors name only the step and the status, because T3's answer or the request could hold a secret. */
async function request(step: string, url: URL, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new Error(`T3 can't be reached (${step}).`);
  }
}

/** True when T3 refuses the sign-in itself, not just this proof, as it does when the clock is off. */
async function isRefused(response: Response): Promise<boolean> {
  if (response.status !== 401) return false;
  const body: any = await response.clone().json().catch(() => ({}));
  return body?.reason === "invalid_credential" && body.dpopFailureReason === undefined;
}

/** This app's own sign-in to T3: a key that never leaves its file, and a one-hour token that renews. */
export class Device {
  #url: string;
  #dir: string;
  #now: () => number;
  #saved: Saved;
  #key: KeyObject;
  #renewing: Promise<void> | null = null;

  private constructor(url: string, dir: string, saved: Saved, now: () => number) {
    this.#url = url;
    this.#dir = dir;
    this.#now = now;
    this.#saved = saved;
    this.#key = createPrivateKey({ key: saved.key, format: "jwk" });
  }

  /** Trades a pairing code for a sign-in of this app's own. */
  static async pair(code: string, url: string, dir: string): Promise<Device> {
    const key = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" });
    const device = new Device(url, dir, { key, token: "", expires: 0 }, Date.now);
    await device.#exchange("pairing", {
      subject_token: code,
      subject_token_type: PAIRING_CODE,
      scope: SCOPES.join(" "),
      client_label: names().inT3,
      client_device_type: "desktop",
      client_os: "macOS",
    });
    return device;
  }

  static load(url: string, dir: string, now: () => number = Date.now): Device | null {
    let text: string;
    try {
      text = readFileSync(join(dir, FILE), "utf8");
    } catch {
      return null;
    }
    try {
      return new Device(url, dir, JSON.parse(text), now);
    } catch {
      throw new Error(`${FILE} is damaged. Run npm run pair.`);
    }
  }

  /** Renews the token if it ends soon or has ended. */
  async fresh(): Promise<void> {
    if (this.#saved.expires - this.#now() < EARLY) await this.#renew();
  }

  async fetch(path: string, method = "GET", body?: string): Promise<Response> {
    await this.fresh();
    let response = await this.#signed(path, method, body);
    if (await isRefused(response)) {
      await this.#renew();
      response = await this.#signed(path, method, body);
      if (await isRefused(response)) throw new SignedOut("T3 has ended this app's sign-in.");
    }
    return response;
  }

  /** The address of the live connection. It holds a one-use ticket, never the token. */
  async socketUrl(): Promise<string> {
    const response = await this.fetch("/api/auth/websocket-ticket/rpc", "POST");
    if (!response.ok) throw new Error(`T3 gave no ticket (${response.status}).`);
    const { ticket } = (await response.json()) as { ticket: string };
    const page = new URL("/ws", this.#url);
    const socket = new URL(page.href.replace(/^http/, "ws"));
    socket.searchParams.set("wsTicket", ticket);
    socket.searchParams.set("dpop", proof(this.#key, this.#saved.key, "GET", page, ticket));
    socket.searchParams.set("orchestrationProtocol", PROTOCOL);
    return socket.href;
  }

  #signed(path: string, method: string, body?: string): Promise<Response> {
    const url = new URL(path, this.#url);
    return request(method, url, {
      method,
      headers: {
        authorization: `DPoP ${this.#saved.token}`,
        dpop: proof(this.#key, this.#saved.key, method, url, this.#saved.token),
        "x-t3-orchestration-protocol": PROTOCOL,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body,
    });
  }

  #renew(): Promise<void> {
    this.#renewing ??= this.#exchange("renewing", {
      subject_token: this.#saved.token,
      subject_token_type: ACCESS_TOKEN,
    }).finally(() => {
      this.#renewing = null;
    });
    return this.#renewing;
  }

  async #exchange(step: string, fields: Record<string, string>): Promise<void> {
    const url = new URL("/oauth/token", this.#url);
    const response = await request(step, url, {
      method: "POST",
      headers: { dpop: proof(this.#key, this.#saved.key, "POST", url) },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
        requested_token_type: ACCESS_TOKEN,
        ...fields,
      }),
    });
    if (await isRefused(response)) throw new SignedOut(`T3 refused ${step}.`);
    if (!response.ok) throw new Error(`T3 couldn't finish ${step} (${response.status}).`);
    const { access_token, expires_in, token_type } = (await response.json()) as Record<string, any>;
    if (token_type !== "DPoP") throw new Error("T3 gave a token that isn't tied to this app's key.");
    this.#saved = { key: this.#saved.key, token: access_token, expires: this.#now() + expires_in * 1000 };
    this.#save();
  }

  #save() {
    privateFolder(this.#dir);
    const file = join(this.#dir, FILE);
    writeFileSync(`${file}.new`, JSON.stringify(this.#saved), { mode: 0o600 });
    renameSync(`${file}.new`, file);
  }
}
