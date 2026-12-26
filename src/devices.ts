// The browsers and phones that are signed in. `signins` holds who may come in, as in the stages before, and `devices` what's known about each.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { DatabaseSync } from "node:sqlite";

/** Where a device comes in: the Mac's own browser, or a phone through Tailscale. */
export type Door = "mac" | "phone";
export type DeviceRow = { id: string; door: Door; name: string; addedAt: number; usedAt: number };
/** Where a browser takes alerts, with the address it knows the app by. */
export type Subscription = { endpoint: string; p256dh: string; auth: string; origin: string };

export const DEVICE_TABLES = `
  CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, door TEXT NOT NULL CHECK (door IN ('mac', 'phone')),
    name TEXT NOT NULL, addedAt INTEGER NOT NULL, usedAt INTEGER NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS pushes (deviceId TEXT PRIMARY KEY, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
    origin TEXT NOT NULL, okAt INTEGER, failing INTEGER NOT NULL DEFAULT 0) STRICT;
  CREATE TABLE IF NOT EXISTS alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, projectId TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('card', 'failed', 'reply')),
    body TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting', 'sent', 'seen', 'over')), UNIQUE (projectId, key)) STRICT;
  CREATE TABLE IF NOT EXISTS deliveries (alertId INTEGER NOT NULL, deviceId TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting', 'sent', 'failed')),
    tries INTEGER NOT NULL DEFAULT 0, nextAt INTEGER NOT NULL, PRIMARY KEY (alertId, deviceId)) STRICT;
  CREATE TABLE IF NOT EXISTS visits (projectId TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (projectId, at)) STRICT;
  CREATE TABLE IF NOT EXISTS stuck (projectId TEXT NOT NULL, linkId INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (projectId, linkId, key)) STRICT;
  CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;`;

/** Counted from the last use. */
const SIGNED_IN_FOR = 30 * 24 * 3600_000;
const MINUTE = 60_000;

/** Emits "change" when the list is another one, and "out" with the ID of a device that was signed out. */
export class Devices extends EventEmitter {
  #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    super();
    this.#db = db;
  }

  /** Only a hash of the token is kept. A page that was already in, with `before`, stays the same device. */
  add(hash: string, door: Door, agent: string, now: number, before?: string): DeviceRow {
    this.#write(() => {
      const known = before === undefined ? undefined : this.#db.prepare("SELECT id FROM devices WHERE hash = ? AND door = ?").get(before, door) as { id: string } | undefined;
      if (known) {
        this.#db.prepare("DELETE FROM signins WHERE hash = ?").run(before!);
        this.#db.prepare("UPDATE devices SET hash = ?, name = ?, usedAt = ? WHERE id = ?").run(hash, nameOf(agent), now, known.id);
      } else this.#row(hash, door, agent, now);
      this.#db.prepare("INSERT INTO signins VALUES (?, ?)").run(hash, now + SIGNED_IN_FOR);
    });
    this.emit("change");
    return this.#find(hash)!;
  }

  /** The device this token belongs to, or null if it isn't signed in at this door. Each use makes the sign-in last longer. */
  use(hash: string, door: Door, agent: string, now: number): DeviceRow | null {
    if (this.#db.prepare("SELECT 1 FROM signins WHERE hash = ? AND expires > ?").get(hash, now) === undefined) return null;
    const known = this.#find(hash);
    // Stage 3 kept no rows, and only knew the Mac.
    if (known ? known.door !== door : door !== "mac") return null;
    if (known && now - known.usedAt < MINUTE) return known;
    this.#write(() => {
      if (known) this.#db.prepare("UPDATE devices SET usedAt = ? WHERE id = ?").run(now, known.id);
      else this.#row(hash, door, agent, now);
      this.#db.prepare("UPDATE signins SET expires = ? WHERE hash = ?").run(now + SIGNED_IN_FOR, hash);
    });
    if (!known) this.emit("change");
    return this.#find(hash);
  }

  list(now = Date.now()): DeviceRow[] {
    return this.#db.prepare("SELECT id, door, name, addedAt, usedAt FROM devices JOIN signins USING (hash) WHERE expires > ? ORDER BY addedAt, devices.rowid").all(now).map((row) => ({ ...row })) as DeviceRow[];
  }

  out(id: string) {
    const gone = this.#db.prepare("SELECT hash FROM devices WHERE id = ?").get(id) as { hash: string } | undefined;
    if (!gone) return;
    this.#write(() => this.#forget(id, gone.hash));
    this.emit("out", id);
    this.emit("change");
  }

  /** Also a browser that signed in with stage 3 and hasn't been back since. */
  outAll() {
    const all = this.#db.prepare("SELECT id FROM devices ORDER BY addedAt, rowid").all() as { id: string }[];
    this.#write(() => this.#db.exec("DELETE FROM signins; DELETE FROM pushes; DELETE FROM devices;"));
    for (const { id } of all) this.emit("out", id);
    this.emit("change");
  }

  /** Takes away those whose sign-in ran out. */
  tidy(now = Date.now()) {
    const old = this.#db.prepare("SELECT id, devices.hash FROM devices LEFT JOIN signins USING (hash) WHERE expires IS NULL OR expires <= ?").all(now) as { id: string; hash: string }[];
    if (old.length === 0) return;
    this.#write(() => { for (const { id, hash } of old) this.#forget(id, hash); });
    for (const { id } of old) this.emit("out", id);
    this.emit("change");
  }

  /** Turns alerts on for a device. An address moves along when the same browser is added again, so nothing arrives twice. */
  subscribe(id: string, { endpoint, p256dh, auth, origin }: Subscription) {
    this.#write(() => {
      this.#db.prepare("DELETE FROM pushes WHERE endpoint = ? AND deviceId <> ?").run(endpoint, id);
      this.#db.prepare(`INSERT INTO pushes (deviceId, endpoint, p256dh, auth, origin) VALUES (?, ?, ?, ?, ?) ON CONFLICT (deviceId) DO UPDATE SET
        okAt = iif(endpoint = excluded.endpoint, okAt, NULL), failing = iif(endpoint = excluded.endpoint, failing, 0), endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin`).run(id, endpoint, p256dh, auth, origin);
    });
    this.emit("change");
  }
  /** With `endpoint`, only if it's still that one. */
  unsubscribe(id: string, endpoint?: string) {
    if (this.#db.prepare("DELETE FROM pushes WHERE deviceId = ? AND endpoint = ifnull(?, endpoint)").run(id, endpoint ?? null).changes) this.emit("change");
  }
  subscription(id: string): (Subscription & { okAt: number | null; failing: number; usedAt: number }) | null {
    const row = this.#db.prepare("SELECT endpoint, p256dh, auth, origin, okAt, failing, usedAt FROM pushes JOIN devices ON devices.id = deviceId WHERE deviceId = ?").get(id);
    return row ? ({ ...row } as any) : null;
  }
  /** How the last try went. */
  pushed(id: string, endpoint: string, { okAt, fails }: { okAt?: number; fails?: number }) {
    if (okAt !== undefined) this.#db.prepare("UPDATE pushes SET okAt = ?, failing = 0 WHERE deviceId = ? AND endpoint = ?").run(okAt, id, endpoint);
    else this.#db.prepare("UPDATE pushes SET failing = failing + ? WHERE deviceId = ? AND endpoint = ?").run(fails!, id, endpoint);
  }

  #find(hash: string): DeviceRow | null {
    const row = this.#db.prepare("SELECT id, door, name, addedAt, usedAt FROM devices WHERE hash = ?").get(hash);
    return row ? ({ ...row } as DeviceRow) : null;
  }
  #row(hash: string, door: Door, agent: string, now: number) {
    this.#db.prepare("INSERT INTO devices VALUES (?, ?, ?, ?, ?, ?)").run(randomUUID(), hash, door, nameOf(agent), now, now);
  }
  #forget(id: string, hash: string) {
    this.#db.prepare("DELETE FROM signins WHERE hash = ?").run(hash);
    this.#db.prepare("DELETE FROM pushes WHERE deviceId = ?").run(id);
    this.#db.prepare("DELETE FROM devices WHERE id = ?").run(id);
  }
  #write(act: () => void) {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      act();
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }
}

/** What a person calls the device. Only fixed words, so nothing a browser says about itself gets on the page. */
export function nameOf(agent: string): string {
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android phone";
  if (!/Macintosh/.test(agent)) return "Browser";
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : null;
  return browser === null ? "Mac" : `Mac, ${browser}`;
}
