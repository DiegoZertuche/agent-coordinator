// T3's sign-in, as a small server that checks what T3 checks.
import { createHash, createPublicKey, verify } from "node:crypto";
import { createServer } from "node:http";

const ACCESS = "urn:ietf:params:oauth:token-type:access_token";

/** Checks sign-ins the way T3 does: the proof's signature, method, address, time, single use and token hash. */
export class FakeT3 {
  url = "";
  requests: { path: string; body: URLSearchParams; raw: string }[] = [];
  token = "";
  key = "";
  revoked = false;
  /** Answers the next request with this instead. */
  next: { status: number; body: object } | null = null;
  #used = new Set<string>();
  #count = 0;
  server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const path = req.url!;
    const body = new URLSearchParams(raw);
    this.requests.push({ path, body, raw });
    const reply = (status: number, json: object) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
    const refuse = (dpopFailureReason?: string) => reply(401, { code: "auth_invalid", reason: "invalid_credential", dpopFailureReason });
    if (this.next) { const { status, body } = this.next; this.next = null; return reply(status, body); }
    const auth = req.headers.authorization;
    const problem = this.check(String(req.headers.dpop), req.method!, `${this.url}${path.split("?")[0]}`, auth?.replace("DPoP ", ""));
    if (problem) return refuse(problem);
    if (path === "/oauth/token") {
      const renewing = body.get("subject_token_type") === ACCESS;
      if (renewing && body.has("scope")) return reply(400, { reason: "invalid_scope" });
      if (this.revoked || body.get("subject_token") !== (renewing ? this.token : "SECRET-CODE")) return refuse();
      this.token = `SECRET-TOKEN-${++this.#count}`;
      return reply(200, { access_token: this.token, token_type: "DPoP", expires_in: 3600, scope: "orchestration:read orchestration:operate" });
    }
    if (this.revoked || auth !== `DPoP ${this.token}`) return refuse();
    if (path.startsWith("/api/auth/websocket-ticket")) return reply(200, { ticket: "SECRET-TICKET" });
    return reply(200, { path });
  });
  check(proof: string, method: string, url: string, token?: string): string | null {
    const [head, payload, signature] = proof.split(".");
    if (!signature) return "missing_proof";
    const { typ, alg, jwk } = JSON.parse(Buffer.from(head, "base64url").toString());
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typ !== "dpop+jwt" || alg !== "ES256" || jwk.d !== undefined) return "malformed_proof";
    if (this.key && this.key !== jwk.x) return "key_mismatch";
    this.key = jwk.x;
    const key = { key: createPublicKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" } as const;
    if (!verify("sha256", Buffer.from(`${head}.${payload}`), key, Buffer.from(signature, "base64url"))) return "invalid_signature";
    if (claims.htm !== method) return "method_mismatch";
    if (claims.htu !== url) return "url_mismatch";
    if (Math.abs(claims.iat - Date.now() / 1000) > 300) return "time_window";
    if (this.#used.has(claims.jti)) return "invalid_proof";
    this.#used.add(claims.jti);
    if (token !== undefined && claims.ath !== createHash("sha256").update(token).digest("base64url")) return "access_token_hash_mismatch";
    return null;
  }
  renewals() { return this.requests.filter((request) => request.body.get("subject_token_type") === ACCESS).length; }
}
