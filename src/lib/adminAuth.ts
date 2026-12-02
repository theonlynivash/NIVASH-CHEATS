import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

export const ADMIN_COOKIE_NAME = "nivash_admin_session";

function getAdminSecret(): string {
  const s = process.env.ADMIN_API_SECRET;
  if (!s || s.length < 16) {
    throw new Error("ADMIN_API_SECRET is not configured");
  }
  return s;
}

export function signAdminToken(ttlSeconds: number): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `admin.${exp}`;
  const sig = createHmac("sha256", getAdminSecret()).update(payload, "utf8").digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdminToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "admin") return false;
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000) || !sig) return false;

  try {
    const expected = createHmac("sha256", getAdminSecret())
      .update(`admin.${parts[1]}`, "utf8")
      .digest("base64url");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(sig, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function isAdminCookieValid(): Promise<boolean> {
  const store = await cookies();
  return verifyAdminToken(store.get(ADMIN_COOKIE_NAME)?.value);
}
