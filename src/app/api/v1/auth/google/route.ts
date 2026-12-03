import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { DEVELOPER_EMAIL, DURATIONS, LIMITS, PLANS } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { verifyGoogleIdToken } from "@/lib/googleAuth";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2 } from "@/lib/tokens";

const GoogleAuthSchema = z.object({
  idToken: z.string().min(20),
  nonce: z.string().min(10),
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i, "Invalid deviceId"),
  installId: z.string().regex(/^[a-f0-9]{32,64}$/i, "Invalid installId"),
  deviceLabel: z.string().trim().min(1).max(64),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  const allowed = await checkRateLimit(`auth:ip:${ipHash}`, LIMITS.AUTH_RATE_MAX_PER_MIN, 60);
  if (!allowed) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many auth requests" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = GoogleAuthSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const { idToken, nonce, deviceId, installId, deviceLabel } = parsed.data;
  const deviceHash = deriveDeviceHash(deviceId);
  const installIdHash = sha256Hex(installId.toLowerCase());

  const identity = await verifyGoogleIdToken(idToken, nonce, deviceHash);
  if (!identity) {
    return NextResponse.json(
      { error: "GOOGLE_TOKEN_INVALID", message: "Google ID token or device-bound nonce verification failed" },
      { status: 401 }
    );
  }

  const rawSession = randomBytes(32).toString("base64url");
  const rawDeviceToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + DURATIONS.SESSION_TTL_SECONDS * 1000);

  const result = await withTransaction(async (client) => {
    const accRes = await client.query<{ id: string; email: string; display_name: string }>(
      `INSERT INTO accounts (google_sub, email, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (google_sub) DO UPDATE
         SET email = EXCLUDED.email,
             display_name = EXCLUDED.display_name,
             updated_at = NOW()
       RETURNING id, email, display_name`,
      [identity.sub, identity.email, identity.name]
    );
    const account = accRes.rows[0];
    if (!account) throw new Error("Failed to upsert account");

    const devRes = await client.query<{ id: string }>(
      `INSERT INTO devices (account_id, device_hash, device_label, last_seen_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (account_id, device_hash) DO UPDATE
         SET device_label = EXCLUDED.device_label,
             last_seen_at = NOW()
       RETURNING id`,
      [account.id, deviceHash, deviceLabel]
    );
    const device = devRes.rows[0];
    if (!device) throw new Error("Failed to upsert device");

    await client.query(
      `INSERT INTO device_sessions (account_id, device_id, install_id_hash, session_hash, device_token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [account.id, device.id, installIdHash, sha256Hex(rawSession), sha256Hex(rawDeviceToken), expiresAt]
    );

    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, device_hash, meta_json)
       VALUES ('AUTH_GOOGLE_LOGIN', $1, $2, $3::jsonb)`,
      [account.id, deviceHash, JSON.stringify({ deviceLabel })]
    );

    return account;
  });

  const isDeveloper = result.email.toLowerCase() === DEVELOPER_EMAIL;
  const nowSec = Math.floor(Date.now() / 1000);
  const devExpSec = nowSec + 365 * 86400;
  const devToken = isDeveloper
    ? signTokenV2({
        a: result.id,
        k: "00000000-0000-0000-0000-000000000000",
        d: deviceHash,
        p: "monthly",
        f: [...PLANS.monthly.features],
        iat: nowSec,
        exp: devExpSec,
        g: PLANS.monthly.graceSec,
      })
    : undefined;

  const res = NextResponse.json(
    {
      session: rawSession,
      deviceToken: rawDeviceToken,
      expiresAt: expiresAt.toISOString(),
      account: {
        id: result.id,
        email: result.email,
        displayName: result.display_name,
      },
      ...(devToken
        ? {
            token: devToken,
            plan: "monthly",
            tokenExpiresAt: new Date(devExpSec * 1000).toISOString(),
            features: PLANS.monthly.features,
          }
        : {}),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );

  res.cookies.set(SESSION_COOKIE_NAME, rawSession, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });

  return res;
}
