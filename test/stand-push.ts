// Stands in for a browser that takes alerts, and for its push service. No test sends to a real one.
import assert from "node:assert/strict";
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";

export const FCM = "https://fcm.googleapis.com/fcm/send/";
/** A browser's side: its keys, and reading what arrives, written from RFC 8291 and 8188. */
export function browser() {
  const own = createECDH("prime256v1"), auth = randomBytes(16);
  own.generateKeys();
  return {
    keys: { p256dh: own.getPublicKey("base64url"), auth: auth.toString("base64url") },
    read(body: Buffer) {
      const salt = body.subarray(0, 16), size = body.readUInt32BE(16), sender = body.subarray(21, 21 + body[20]), rest = body.subarray(21 + body[20]);
      assert.ok(rest.length <= size && body.length <= 4096);
      const hkdf = (key: Buffer, salt: Buffer, info: Buffer | string, length: number) => Buffer.from(hkdfSync("sha256", key, salt, info, length));
      const key = hkdf(own.computeSecret(sender), auth, Buffer.concat([Buffer.from("WebPush: info\0"), own.getPublicKey(), sender]), 32);
      const open = createDecipheriv("aes-128-gcm", hkdf(key, salt, "Content-Encoding: aes128gcm\0", 16), hkdf(key, salt, "Content-Encoding: nonce\0", 12));
      open.setAuthTag(rest.subarray(-16));
      const plain = Buffer.concat([open.update(rest.subarray(0, -16)), open.final()]);
      assert.equal(plain.at(-1), 2);
      return JSON.parse(plain.subarray(0, -1).toString());
    },
  };
}


export type Shown = { to: string; topic: string; title: string; body: string; navigate: string };
/** A push service with its browsers. `answer` is what it says to each push: a status, or null for no answer at all. */
export function standPush() {
  const browsers = new Map<string, ReturnType<typeof browser>>(), shown: Shown[] = [], data: string[] = [], tried: { to: string; topic: string }[] = [];
  const service = {
    /** What reached a browser, in order, and every try with those that failed. */
    shown, tried,
    /** The same as the browser hands it to the service worker. */
    data,
    answer: (_to: string): number | null | Promise<number | null> => 201,
    /** What a browser hands the page when alerts are turned on. */
    add(name: string) {
      const one = browser();
      browsers.set(name, one);
      return { endpoint: `${FCM}${name}`, keys: one.keys };
    },
    post: (async (url: any, init: any) => {
      const to = String(url).slice(FCM.length), { topic } = init.headers, answer = service.answer(to);
      tried.push({ to, topic });
      const status = await answer;
      if (status === null) throw new Error("no answer");
      if (status < 300) {
        const all = browsers.get(to)!.read(Buffer.from(init.body)), { title, body, navigate } = all.notification;
        data.push(JSON.stringify(all));
        shown.push({ to, topic, title, body, navigate });
      }
      return new Response(null, { status });
    }) as typeof fetch,
  };
  return service;
}
