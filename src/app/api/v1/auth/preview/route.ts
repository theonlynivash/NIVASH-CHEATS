import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { DURATIONS } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";

/**
 * Local/staging preview sign-in when GOOGLE_WEB_CLIENT_ID is not yet configured.
 * Disabled automatically as soon as GOOGLE_WEB_CLIENT_ID is set.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  if (process.env.GOOGLE_WEB_CLIENT_ID) {
    return NextResponse.json(
      { error: "DISABLED", message: "Use Google Sign-In in production" },
      { status: 403 }
    );
  }

  const rawSession = randomBytes(32).toString("base64url");
  const rawDeviceToken = randomBytes(32).toString("base64url");
  const deviceHash = deriveDeviceHash("0".repeat(64));
  const expiresAt = new Date(Date.now() + DURATIONS.SESSION_TTL_SECONDS * 1000);

  await withTransaction(async (client) => {
    const accRes = await client.query<{ id: string }>(
      `INSERT INTO accounts (google_sub, email, display_name)
       VALUES ('preview_local_user', 'preview@nivash.local', 'Preview User')
       ON CONFLICT (google_sub) DO UPDATE SET updated_at = NOW()
       RETURNING id`
    );
    const accountId = accRes.rows[0]!.id;

    const devRes = await client.query<{ id: string }>(
      `INSERT INTO devices (account_id, device_hash, device_label, last_seen_at)
       VALUES ($1, $2, 'Web Browser Preview', NOW())
       ON CONFLICT (account_id, device_hash) DO UPDATE SET last_seen_at = NOW()
       RETURNING id`,
      [accountId, deviceHash]
    );
    const deviceId = devRes.rows[0]!.id;

    await client.query(
      `INSERT INTO device_sessions (account_id, device_id, install_id_hash, session_hash, device_token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [accountId, deviceId, sha256Hex("web_preview"), sha256Hex(rawSession), sha256Hex(rawDeviceToken), expiresAt]
    );
  });

  const res = NextResponse.redirect(new URL("/", req.url), 303);
  res.cookies.set(SESSION_COOKIE_NAME, rawSession, {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
  return res;
}
