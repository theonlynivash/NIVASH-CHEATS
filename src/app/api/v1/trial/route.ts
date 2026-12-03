import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { LIMITS, PLANS } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { verifyPlayIntegrity } from "@/lib/integrity";
import { generateLicenseKey, hashKey, keyPrefix } from "@/lib/keys";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2 } from "@/lib/tokens";

const TrialSchema = z.object({
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i, "Valid deviceId required"),
  deviceLabel: z.string().trim().min(1).max(64).optional(),
  integrityToken: z.string().min(1).optional(),
  appVersion: z.string().min(1).max(32).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  const ipOk = await checkRateLimit(`trial:ip:${ipHash}`, LIMITS.TRIAL_RATE_MAX_PER_MIN, 60);
  if (!ipOk) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many trial requests" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = TrialSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const deviceHash = deriveDeviceHash(parsed.data.deviceId);
  const deviceLabel = parsed.data.deviceLabel ?? "Android Device";

  if (parsed.data.integrityToken) {
    const integrity = await verifyPlayIntegrity(parsed.data.integrityToken, deviceHash);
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
    // Enforce 1 trial per deviceHash ever
    const existingTrial = await client.query<{ id: string }>(
      `SELECT id FROM audit_logs WHERE event_type = 'TRIAL_CLAIMED' AND device_hash = $1 LIMIT 1`,
      [deviceHash]
    );
    if (existingTrial.rowCount && existingTrial.rowCount > 0) {
      return { claimed: false as const };
    }

    const accRes = await client.query<{ id: string }>(
      `INSERT INTO accounts (google_sub, email, display_name, trial_claimed_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (google_sub) DO UPDATE SET updated_at = NOW()
       RETURNING id`,
      [`device_trial:${deviceHash}`, `trial+${deviceHash.slice(0, 8)}@device.local`, deviceLabel]
    );
    const accountId = accRes.rows[0]!.id;

    const devRes = await client.query<{ id: string }>(
      `INSERT INTO devices (account_id, device_hash, device_label, last_seen_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (account_id, device_hash) DO UPDATE SET last_seen_at = NOW()
       RETURNING id`,
      [accountId, deviceHash, deviceLabel]
    );
    const deviceId = devRes.rows[0]!.id;

    const keyRes = await client.query<{ id: string }>(
      `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, status, activated_at, expires_at)
       VALUES ($1, $2, $3, 'trial', 'active', NOW(), $4)
       RETURNING id`,
      [accountId, keyHash, prefix, expiresAt]
    );
    const keyId = keyRes.rows[0]!.id;

    await client.query(
      `INSERT INTO bindings (key_id, device_id, device_hash, active)
       VALUES ($1, $2, $3, TRUE)`,
      [keyId, deviceId, deviceHash]
    );

    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, device_hash, meta_json)
       VALUES ('TRIAL_CLAIMED', $1, $2, $3, $4::jsonb)`,
      [accountId, keyId, deviceHash, JSON.stringify({ appVersion: parsed.data.appVersion ?? "2.0" })]
    );

    return { claimed: true as const, accountId, keyId };
  });

  if (!outcome.claimed) {
    return NextResponse.json(
      { error: "TRIAL_ALREADY_CLAIMED", message: "Free 5-hour trial already claimed on this device" },
      { status: 409 }
    );
  }

  const token = signTokenV2({
    a: outcome.accountId,
    k: outcome.keyId,
    d: deviceHash,
    p: "trial",
    f: [...plan.features],
    iat: nowSec,
    exp: expSec,
    g: plan.graceSec,
  });

  return NextResponse.json(
    { token, expiresAt: expiresAt.toISOString(), plan: "trial", features: plan.features },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
