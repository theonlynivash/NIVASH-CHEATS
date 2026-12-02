import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import type { FeatureFlag, PlanId } from "./config";

export interface TokenPayloadV2 {
  a: string; // accountId (UUID)
  k: string; // keyId (UUID)
  d: string; // deviceHash
  p: PlanId; // plan
  f: FeatureFlag[]; // signed feature flags
  iat: number; // issued at (epoch sec)
  exp: number; // expires at (epoch sec)
  g: number; // offline grace (sec)
}

function getPrivateKeyPem(): string {
  const pem = process.env.ED25519_PRIVATE_KEY_PEM;
  if (!pem) throw new Error("ED25519_PRIVATE_KEY_PEM is not configured");
  return pem.replace(/\\n/g, "\n");
}

function getPublicKeyPem(): string {
  const pem = process.env.ED25519_PUBLIC_KEY_PEM;
  if (!pem) throw new Error("ED25519_PUBLIC_KEY_PEM is not configured");
  return pem.replace(/\\n/g, "\n");
}

const VALID_FEATURES: ReadonlySet<string> = new Set([
  "OVERLAY",
  "MACRO_RECORD",
  "MACRO_HUMANIZE",
  "CHORD_MULTITOUCH",
  "PROFILE_SYNC",
]);

export function signTokenV2(payload: TokenPayloadV2, privateKeyPem?: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signingInput = Buffer.from(`v2.${payloadB64}`, "utf8");
  const key = createPrivateKey(privateKeyPem ?? getPrivateKeyPem());
  const sig = sign(null, signingInput, key);
  return `v2.${payloadB64}.${sig.toString("base64url")}`;
}

export function verifyTokenV2(token: string, publicKeyPem?: string): TokenPayloadV2 | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v2") return null;
  const payloadB64 = parts[1];
  const sigB64 = parts[2];
  if (!payloadB64 || !sigB64) return null;

  try {
    const signingInput = Buffer.from(`v2.${payloadB64}`, "utf8");
    const sig = Buffer.from(sigB64, "base64url");
    const key = createPublicKey(publicKeyPem ?? getPublicKeyPem());
    if (!verify(null, signingInput, key, sig)) return null;

    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as unknown;
    if (typeof parsed !== "object" || parsed === null) return null;
    const obj = parsed as Record<string, unknown>;

    if (
      typeof obj.a !== "string" ||
      typeof obj.k !== "string" ||
      typeof obj.d !== "string" ||
      (obj.p !== "trial" && obj.p !== "weekly" && obj.p !== "monthly") ||
      !Array.isArray(obj.f) ||
      typeof obj.iat !== "number" ||
      typeof obj.exp !== "number" ||
      typeof obj.g !== "number"
    ) {
      return null;
    }

    const features: FeatureFlag[] = [];
    for (const item of obj.f) {
      if (typeof item !== "string" || !VALID_FEATURES.has(item)) return null;
      features.push(item as FeatureFlag);
    }

    return {
      a: obj.a,
      k: obj.k,
      d: obj.d,
      p: obj.p,
      f: features,
      iat: obj.iat,
      exp: obj.exp,
      g: obj.g,
    };
  } catch {
    return null;
  }
}

