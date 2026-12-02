import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionAndDevice } from "@/lib/authGuard";
import { LIMITS, PLANS } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { verifyPlayIntegrity } from "@/lib/integrity";
import { generateLicenseKey, hashKey, keyPrefix } from "@/lib/keys";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2 } from "@/lib/tokens";

const TrialSchema = z.object({
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
  integrityToken: z.string().min(1).optional(),
  appVersion: z.string().min(1).max(32).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  const ipOk = await checkRateLimit(`trial:ip:${ipHash}`, LIMITS.TRIAL_RATE_MAX_PER_MIN, 60);
  if (!ipOk) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many trial requests" }, { status: 429 });
  }

  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    // Allow empty body when session already scopes device
  }

  const parsed = TrialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const expectedDeviceHash = parsed.data.deviceId ? deriveDeviceHash(parsed.data.deviceId) : undefined;
  const auth = await requireSessionAndDevice(req, expectedDeviceHash);
  if (!auth.ok) return auth.res;

  const accOk = await checkRateLimit(`trial:acc:${auth.ctx.accountId}`, LIMITS.TRIAL_RATE_MAX_PER_MIN, 60);
  if (!accOk) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many trial requests" }, { status: 429 });
  }

  let integrityStatus = "not_provided";
  if (parsed.data.integrityToken) {
    const integrity = await verifyPlayIntegrity(parsed.data.integrityToken, auth.ctx.deviceHash);
    integrityStatus = integrity.ok ? "passed" : `warn:${integrity.reason ?? "failed"}`;
    if (!integrity.ok && process.env.PLAY_INTEGRITY_STRICT === "true") {
      return NextResponse.json(
        { error: "INTEGRITY_FAILED", message: integrity.reason ?? "Integrity check failed" },
        { status: 403 }
      );
    }
  }

  const plan = PLANS.trial;
  const rawKey = generateLicenseKey();
  const keyHash = hashKey(rawKey);
  const prefix = keyPrefix(rawKey);
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = nowSec + plan.durationSec;
  const expiresAt = new Date(expSec * 1000);

  const outcome = await withTransaction(async (client) => {
    const claimRes = await client.query<{ id: string }>(
      `UPDATE accounts
       SET trial_claimed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND trial_claimed_at IS NULL
       RETURNING id`,
      [auth.ctx.accountId]
    );
    if (claimRes.rowCount !== 1) {
      return { claimed: false as const };
    }

    const keyRes = await client.query<{ id: string }>(
      `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, status, activated_at, expires_at)
       VALUES ($1, $2, $3, 'trial', 'active', NOW(), $4)
       RETURNING id`,
      [auth.ctx.accountId, keyHash, prefix, expiresAt]
    );
    const keyId = keyRes.rows[0]?.id;
    if (!keyId) throw new Error("Failed to insert trial key");

    await client.query(
      `INSERT INTO bindings (key_id, device_id, device_hash, active)
       VALUES ($1, $2, $3, TRUE)`,
      [keyId, auth.ctx.deviceId, auth.ctx.deviceHash]
    );

    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, device_hash, meta_json)
       VALUES ('TRIAL_CLAIMED', $1, $2, $3, $4::jsonb)`,
      [
        auth.ctx.accountId,
        keyId,
        auth.ctx.deviceHash,
        JSON.stringify({ appVersion: parsed.data.appVersion ?? "unknown", integrityStatus }),
      ]
    );

    return { claimed: true as const, keyId };
  });

  if (!outcome.claimed) {
    return NextResponse.json(
      { error: "TRIAL_ALREADY_CLAIMED", message: "Trial has already been claimed on this account" },
      { status: 409 }
    );
  }

  const token = signTokenV2({
    a: auth.ctx.accountId,
    k: outcome.keyId,
    d: auth.ctx.deviceHash,
    p: "trial",
    f: [...plan.features],
    iat: nowSec,
    exp: expSec,
    g: plan.graceSec,
  });

  return NextResponse.json(
    {
      token,
      expiresAt: expiresAt.toISOString(),
      plan: "trial",
      features: plan.features,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
