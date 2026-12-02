import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { DURATIONS } from "./config";
import { getPool } from "./db";

export interface GoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

interface GoogleJwk {
  kid: string;
  kty: string;
  alg: string;
  use: string;
  n: string;
  e: string;
}

let cachedJwks: { keys: GoogleJwk[]; fetchedAtMs: number } | null = null;

function hashNonce(nonce: string): string {
  return createHash("sha256").update(nonce, "utf8").digest("hex");
}

export async function issueAuthNonce(
  deviceHash: string
): Promise<{ nonce: string; expiresAt: string }> {
  const nonce = randomBytes(24).toString("base64url");
  const expiresAt = new Date(Date.now() + DURATIONS.NONCE_TTL_SECONDS * 1000);
  await getPool().query(
    `INSERT INTO auth_nonces (nonce_hash, device_hash, expires_at) VALUES ($1, $2, $3)`,
    [hashNonce(nonce), deviceHash, expiresAt]
  );
  return { nonce, expiresAt: expiresAt.toISOString() };
}

async function consumeAuthNonce(nonce: string, deviceHash: string): Promise<boolean> {
  const res = await getPool().query<{ nonce_hash: string }>(
    `UPDATE auth_nonces
     SET used_at = NOW()
     WHERE nonce_hash = $1
       AND device_hash = $2
       AND used_at IS NULL
       AND expires_at > NOW()
     RETURNING nonce_hash`,
    [hashNonce(nonce), deviceHash]
  );
  return res.rowCount === 1;
}

async function getGoogleJwks(): Promise<GoogleJwk[]> {
  if (cachedJwks && Date.now() - cachedJwks.fetchedAtMs < 60 * 60 * 1000) {
    return cachedJwks.keys;
  }
  const resp = await fetch("https://www.googleapis.com/oauth2/v3/certs", {
    cache: "no-store",
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Google JWKS: HTTP ${resp.status}`);
  }
  const body = (await resp.json()) as { keys?: GoogleJwk[] };
  if (!body.keys || body.keys.length === 0) {
    throw new Error("Empty Google JWKS response");
  }
  cachedJwks = { keys: body.keys, fetchedAtMs: Date.now() };
  return body.keys;
}

/**
 * Verifies a Google OIDC ID token server-side:
 *   1) RS256 signature against Google's JWKS
 *   2) aud == GOOGLE_WEB_CLIENT_ID
 *   3) iss in ['https://accounts.google.com', 'accounts.google.com']
 *   4) exp > now
 *   5) nonce matches a single-use server-issued nonce bound to this deviceHash
 */
export async function verifyGoogleIdToken(
  idToken: string,
  expectedNonce: string,
  deviceHash: string
): Promise<GoogleIdentity | null> {
  const clientId = process.env.GOOGLE_WEB_CLIENT_ID;
  if (!clientId) {
    throw new Error("GOOGLE_WEB_CLIENT_ID is not configured");
  }

  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  if (!headerB64 || !payloadB64 || !sigB64) return null;

  let header: { kid?: string; alg?: string };
  let payload: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    aud?: string;
    iss?: string;
    exp?: number;
    nonce?: string;
  };

  try {
    header = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8")) as {
      kid?: string;
      alg?: string;
    };
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as typeof payload;
  } catch {
    return null;
  }

  if (header.alg !== "RS256" || !header.kid) return null;

  const jwks = await getGoogleJwks();
  const jwk = jwks.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const keyObj = createPublicKey({ key: jwk as unknown as Record<string, string>, format: "jwk" });
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, "utf8");
  const sig = Buffer.from(sigB64, "base64url");
  if (!verify("RSA-SHA256", signingInput, keyObj, sig)) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== clientId) return null;
  if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") {
    return null;
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) return null;
  if (payload.nonce !== expectedNonce) return null;
  if (typeof payload.sub !== "string" || payload.sub.length === 0) return null;
  if (typeof payload.email !== "string" || payload.email_verified !== true) return null;

  const nonceConsumed = await consumeAuthNonce(expectedNonce, deviceHash);
  if (!nonceConsumed) return null;

  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof payload.name === "string" ? payload.name : "",
  };
}
