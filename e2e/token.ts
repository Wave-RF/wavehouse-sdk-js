import { createHmac } from "node:crypto";

// Matches auth.jwt_secret in testdata/settings/config.json.
const JWT_SECRET = "sdk-e2e-secret";

/** Signs an HS256 JWT with the stack's secret, carrying role in the configured claim. */
export function mintToken(role: string, ttlSeconds: number): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const signing = `${enc({ alg: "HS256", typ: "JWT" })}.${enc({
    sub: "sdk-e2e",
    role,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  })}`;
  const sig = createHmac("sha256", JWT_SECRET).update(signing).digest("base64url");
  return `${signing}.${sig}`;
}
