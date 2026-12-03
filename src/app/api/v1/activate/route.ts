import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authError } from "@/lib/authGuard";
import { LIMITS, PLANS, type PlanId } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { deriveDeviceHash } from "@/lib/device";
import { verifyPlayIntegrity } from "@/lib/integrity";
import { hashKey } from "@/lib/keys";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2 } from "@/lib/tokens";

const ActivateSchema = z.object({
  key: z.string().min(8).max(64),
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i, "Valid deviceId required"),
  deviceLabel: z.string().trim().min(1).max(64).optional(),
  integrityToken: z.string().min(1).optional(),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  const ipOk = await checkRateLimit(`activate:ip:${ipHash}`, LIMITS.ACTIVATE_RATE_MAX_PER_MIN, 60);
  if (!ipOk) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many activation attempts" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = ActivateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const deviceHash = deriveDeviceHash(parsed.data.deviceId);
  const deviceLabel = parsed.data.deviceLabel ?? "Android Device";

  const devOk = await checkRateLimit(`activate:dev:${deviceHash}`, LIMITS.ACTIVATE_RATE_MAX_PER_MIN, 60);
  if (!devOk) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many activation attempts" }, { status: 429 });
  }

  let integrityStatus = "not_provided";
  if (parsed.data.integrityToken) {
    const integrity = await verifyPlayIntegrity(parsed.data.integrityToken, deviceHash);
    integrityStatus = integrity.ok ? "passed" : `warn:${integrity.reason ?? "failed"}`;
    if (!integrity.ok && process.env.PLAY_INTEGRITY_STRICT === "true") {
      return NextResponse.json(
        { error: "INTEGRITY_FAILED", message: integrity.reason ?? "Play Integrity check failed" },
        { status: 403 }
      );
    }
  }

  const hashed = hashKey(parsed.data.key);

  const txResult = await withTransaction(async (client) => {
    const keyRes = await client.query<{
      id: string;
      owner_account_id: string;
      plan: PlanId;
      status: string;
      expires_at: Date | null;
      last_rebound_at: Date | null;
      bound_device_hash: string | null;
      binding_active: boolean | null;
      bound_at: Date | null;
      bound_device_label: string | null;
    }>(
      `SELECT k.id, k.owner_account_id, k.plan, k.status, k.expires_at, k.last_rebound_at,
              b.device_hash AS bound_device_hash, b.active AS binding_active,
              b.bound_at, d.device_label AS bound_device_label
       FROM keys k
       LEFT JOIN bindings b ON b.key_id = k.id
       LEFT JOIN devices d ON d.id = b.device_id
       WHERE k.key_hash = $1
       FOR UPDATE OF k`,
      [hashed]
    );

    const row = keyRes.rows[0];
    if (!row) {
      return { kind: "error" as const, res: authError("KEY_NOT_FOUND", "Invalid license key", 404) };
    }
    if (row.status === "revoked") {
      return { kind: "error" as const, res: authError("KEY_REVOKED", "Key has been revoked", 403) };
    }

    const planSpec = PLANS[row.plan];
    let expiresAt = row.expires_at;

    // Different device already bound -> 409 refuse multi-device login
    if (row.binding_active && row.bound_device_hash && row.bound_device_hash !== deviceHash) {
      const lastChange = row.last_rebound_at ?? row.bound_at ?? new Date(0);
      const nextRebindMs = lastChange.getTime() + LIMITS.REBIND_COOLDOWN_DAYS * 86400 * 1000;
      const rebindEligible = Date.now() >= nextRebindMs;
      return {
        kind: "error" as const,
        res: NextResponse.json(
          {
            error: "DEVICE_MISMATCH",
            message: "Key is bound to another device (" + (row.bound_device_label ?? "Another phone") + ")",
            boundDeviceLabel: row.bound_device_label ?? "Another device",
            rebindEligible,
            nextRebindAt: new Date(nextRebindMs).toISOString(),
          },
          { status: 409, headers: { "Cache-Control": "no-store" } }
        ),
      };
    }

    if (row.status === "active" && expiresAt && expiresAt.getTime() <= Date.now()) {
      await client.query(`UPDATE keys SET status = 'expired' WHERE id = $1`, [row.id]);
      return { kind: "error" as const, res: authError("PLAN_EXPIRED", "Key has expired", 403) };
    }
    if (row.status === "expired") {
      return { kind: "error" as const, res: authError("PLAN_EXPIRED", "Key has expired", 403) };
    }

    // Ensure device row exists under the key owner's account
    const devRes = await client.query<{ id: string }>(
      `INSERT INTO devices (account_id, device_hash, device_label, last_seen_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (account_id, device_hash) DO UPDATE
         SET device_label = EXCLUDED.device_label,
             last_seen_at = NOW()
       RETURNING id`,
      [row.owner_account_id, deviceHash, deviceLabel]
    );
    const deviceId = devRes.rows[0]!.id;

    if (row.status === "unused" || !expiresAt) {
      expiresAt = new Date(Date.now() + planSpec.durationSec * 1000);
      await client.query(
        `UPDATE keys SET status = 'active', activated_at = NOW(), expires_at = $2 WHERE id = $1`,
        [row.id, expiresAt]
      );
    }

    await client.query(
      `INSERT INTO bindings (key_id, device_id, device_hash, active)
       VALUES ($1, $2, $3, TRUE)
       ON CONFLICT (key_id) DO UPDATE
         SET device_id = EXCLUDED.device_id,
             device_hash = EXCLUDED.device_hash,
             active = TRUE`,
      [row.id, deviceId, deviceHash]
    );

    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, device_hash, meta_json)
       VALUES ('KEY_ACTIVATED', $1, $2, $3, $4::jsonb)`,
      [row.owner_account_id, row.id, deviceHash, JSON.stringify({ integrityStatus, deviceLabel })]
    );

    return {
      kind: "ok" as const,
      accountId: row.owner_account_id,
      keyId: row.id,
      plan: row.plan,
      expiresAt,
      features: planSpec.features,
      graceSec: planSpec.graceSec,
    };
  });

  if (txResult.kind === "error") {
    return txResult.res;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = Math.floor(txResult.expiresAt.getTime() / 1000);
  const token = signTokenV2({
    a: txResult.accountId,
    k: txResult.keyId,
    d: deviceHash,
    p: txResult.plan,
    f: [...txResult.features],
    iat: nowSec,
    exp: expSec,
    g: txResult.graceSec,
  });

  return NextResponse.json(
    {
      token,
      expiresAt: txResult.expiresAt.toISOString(),
      plan: txResult.plan,
      features: txResult.features,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
