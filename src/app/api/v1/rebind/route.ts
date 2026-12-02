import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authError, requireSessionAndDevice } from "@/lib/authGuard";
import { LIMITS, PLANS, type PlanId } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { hashKey } from "@/lib/keys";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";
import { signTokenV2 } from "@/lib/tokens";

const RebindSchema = z.object({
  key: z.string().min(8).max(64),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  if (!(await checkRateLimit(`rebind:ip:${ipHash}`, LIMITS.REBIND_RATE_MAX_PER_MIN, 60))) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many rebind attempts" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = RebindSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid key" },
      { status: 400 }
    );
  }

  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) return auth.res;

  if (!(await checkRateLimit(`rebind:acc:${auth.ctx.accountId}`, LIMITS.REBIND_RATE_MAX_PER_MIN, 60))) {
    return NextResponse.json({ error: "RATE_LIMITED", message: "Too many rebind attempts" }, { status: 429 });
  }

  const hashed = hashKey(parsed.data.key);

  const tx = await withTransaction(async (client) => {
    const res = await client.query<{
      id: string;
      owner_account_id: string;
      plan: PlanId;
      status: string;
      expires_at: Date | null;
      last_rebound_at: Date | null;
      bound_device_hash: string | null;
      bound_at: Date | null;
    }>(
      `SELECT k.id, k.owner_account_id, k.plan, k.status, k.expires_at, k.last_rebound_at,
              b.device_hash AS bound_device_hash, b.bound_at
       FROM keys k
       LEFT JOIN bindings b ON b.key_id = k.id
       WHERE k.key_hash = $1
       FOR UPDATE OF k`,
      [hashed]
    );
    const row = res.rows[0];
    if (!row) return { kind: "err" as const, res: authError("KEY_NOT_FOUND", "Key not found", 404) };
    if (row.owner_account_id !== auth.ctx.accountId) {
      return { kind: "err" as const, res: authError("ACCOUNT_MISMATCH", "Key belongs to another account", 403) };
    }
    if (row.status === "revoked") {
      return { kind: "err" as const, res: authError("KEY_REVOKED", "Key was revoked", 403) };
    }
    if (!row.expires_at || row.expires_at.getTime() <= Date.now()) {
      return { kind: "err" as const, res: authError("PLAN_EXPIRED", "Key has expired", 403) };
    }

    const lastChange = row.last_rebound_at ?? row.bound_at ?? new Date(0);
    const nextRebindMs = lastChange.getTime() + LIMITS.REBIND_COOLDOWN_DAYS * 86400 * 1000;
    if (row.bound_device_hash && row.bound_device_hash !== auth.ctx.deviceHash && Date.now() < nextRebindMs) {
      return {
        kind: "err" as const,
        res: NextResponse.json(
          {
            error: "REBIND_COOLDOWN",
            message: "One rebind per 30 days allowed",
            nextRebindAt: new Date(nextRebindMs).toISOString(),
          },
          { status: 429 }
        ),
      };
    }

    if (row.bound_device_hash && row.bound_device_hash !== auth.ctx.deviceHash) {
      await client.query(
        `INSERT INTO key_rebinds (key_id, from_device_hash, to_device_hash, reason)
         VALUES ($1, $2, $3, 'self_serve')`,
        [row.id, row.bound_device_hash, auth.ctx.deviceHash]
      );
      // Immediately revoke sessions on the previous device
      await client.query(
        `UPDATE device_sessions
         SET revoked_at = NOW()
         WHERE account_id = $1 AND device_id <> $2 AND revoked_at IS NULL`,
        [auth.ctx.accountId, auth.ctx.deviceId]
      );
    }

    await client.query(
      `UPDATE keys SET last_rebound_at = NOW(), rebind_count = rebind_count + 1, status = 'active'
       WHERE id = $1`,
      [row.id]
    );

    await client.query(
      `INSERT INTO bindings (key_id, device_id, device_hash, bound_at, active)
       VALUES ($1, $2, $3, NOW(), TRUE)
       ON CONFLICT (key_id) DO UPDATE
         SET device_id = EXCLUDED.device_id,
             device_hash = EXCLUDED.device_hash,
             bound_at = NOW(),
             active = TRUE`,
      [row.id, auth.ctx.deviceId, auth.ctx.deviceHash]
    );

    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, device_hash)
       VALUES ('KEY_REBOUND', $1, $2, $3)`,
      [auth.ctx.accountId, row.id, auth.ctx.deviceHash]
    );

    return { kind: "ok" as const, keyId: row.id, plan: row.plan, expiresAt: row.expires_at };
  });

  if (tx.kind === "err") return tx.res;

  const planSpec = PLANS[tx.plan];
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = Math.floor(tx.expiresAt.getTime() / 1000);
  const token = signTokenV2({
    a: auth.ctx.accountId,
    k: tx.keyId,
    d: auth.ctx.deviceHash,
    p: tx.plan,
    f: [...planSpec.features],
    iat: nowSec,
    exp: expSec,
    g: planSpec.graceSec,
  });

  return NextResponse.json(
    { token, expiresAt: tx.expiresAt.toISOString(), plan: tx.plan, features: planSpec.features },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
