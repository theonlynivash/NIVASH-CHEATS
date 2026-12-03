import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authError } from "@/lib/authGuard";
import { LIMITS, PLANS, type PlanId } from "@/lib/config";
import { getPool } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2, verifyTokenV2 } from "@/lib/tokens";

const RefreshSchema = z.object({
  token: z.string().min(20),
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i, "Valid deviceId required"),
});

export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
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

  const deviceHash = deriveDeviceHash(parsed.data.deviceId);
  if (deviceHash !== tokenPayload.d) {
    return authError("DEVICE_MISMATCH", "deviceId does not match token", 403);
  }

  const res = await getPool().query<{
    id: string;
    owner_account_id: string;
    plan: PlanId;
    status: string;
    expires_at: Date | null;
    bound_device_hash: string | null;
    binding_active: boolean | null;
  }>(
    `SELECT k.id, k.owner_account_id, k.plan, k.status, k.expires_at,
            b.device_hash AS bound_device_hash, b.active AS binding_active
     FROM keys k
     LEFT JOIN bindings b ON b.key_id = k.id
     WHERE k.id = $1`,
    [tokenPayload.k]
  );

  const row = res.rows[0];
  if (!row) return authError("KEY_NOT_FOUND", "Key does not exist", 404);
  if (row.owner_account_id !== tokenPayload.a) {
    return authError("ACCOUNT_MISMATCH", "Key belongs to another account", 403);
  }
  if (row.status === "revoked") {
    return authError("KEY_REVOKED", "Key was revoked", 403);
  }
  if (!row.binding_active || row.bound_device_hash !== deviceHash) {
    return authError("BINDING_MISMATCH", "Key is bound to another device", 409);
  }
  if (row.status !== "active" || !row.expires_at || row.expires_at.getTime() <= Date.now()) {
    return authError("PLAN_EXPIRED", "Plan has expired", 403);
  }

  const planSpec = PLANS[row.plan];
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = Math.floor(row.expires_at.getTime() / 1000);

  const freshToken = signTokenV2({
    a: row.owner_account_id,
    k: row.id,
    d: deviceHash,
    p: row.plan,
    f: [...planSpec.features],
    iat: nowSec,
    exp: expSec,
    g: planSpec.graceSec,
  });

  return NextResponse.json(
    {
      token: freshToken,
      expiresAt: row.expires_at.toISOString(),
      plan: row.plan,
      features: planSpec.features,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
