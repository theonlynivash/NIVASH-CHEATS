import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  authError,
  DEVICE_TOKEN_HEADER,
  requireSessionAndDevice,
  sha256Hex,
  verifyKeyFourWay,
} from "@/lib/authGuard";
import { LIMITS, PLANS } from "@/lib/config";
import { getPool } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2, verifyTokenV2 } from "@/lib/tokens";

const RefreshSchema = z.object({
  token: z.string().min(20),
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
});

// Pure uptime healthcheck — idempotent, never rotates tokens, never cached
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { ok: true },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  const ipOk = await checkRateLimit(`refresh:ip:${ipHash}`, LIMITS.REFRESH_RATE_MAX_PER_MIN, 60);
  if (!ipOk) {
    return NextResponse.json(
      { error: "RATE_LIMITED", message: "Too many refresh requests" },
      { status: 429, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "BAD_JSON", message: "Invalid JSON body" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const parsed = RefreshSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const tokenPayload = verifyTokenV2(parsed.data.token);
  if (!tokenPayload) {
    return authError("SESSION_INVALID", "Invalid or tampered token signature", 401);
  }

  if (parsed.data.deviceId) {
    const requestedHash = deriveDeviceHash(parsed.data.deviceId);
    if (requestedHash !== tokenPayload.d) {
      return authError("DEVICE_MISMATCH", "deviceId does not match token", 403);
    }
  }

  // Four-way check: 1) session valid, 2) deviceHash matches session, 3) account owns key, 4) binding & plan active
  const auth = await requireSessionAndDevice(req, tokenPayload.d);
  if (!auth.ok) return auth.res;

  if (tokenPayload.a !== auth.ctx.accountId) {
    return authError("ACCOUNT_MISMATCH", "Token account does not match session", 403);
  }

  const fourWay = await verifyKeyFourWay(tokenPayload.k, auth.ctx);
  if (!fourWay.ok) return fourWay.res;

  const newDeviceToken = randomBytes(32).toString("base64url");
  await getPool().query(
    `UPDATE device_sessions SET device_token_hash = $1 WHERE id = $2`,
    [sha256Hex(newDeviceToken), auth.ctx.sessionId]
  );

  const planSpec = PLANS[fourWay.key.plan];
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = Math.floor(fourWay.key.expiresAt.getTime() / 1000);

  const freshToken = signTokenV2({
    a: auth.ctx.accountId,
    k: fourWay.key.keyId,
    d: auth.ctx.deviceHash,
    p: fourWay.key.plan,
    f: [...planSpec.features],
    iat: nowSec,
    exp: expSec,
    g: planSpec.graceSec,
  });

  const res = NextResponse.json(
    {
      token: freshToken,
      expiresAt: fourWay.key.expiresAt.toISOString(),
      plan: fourWay.key.plan,
      features: planSpec.features,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  res.headers.set(DEVICE_TOKEN_HEADER, newDeviceToken);
  return res;
}
