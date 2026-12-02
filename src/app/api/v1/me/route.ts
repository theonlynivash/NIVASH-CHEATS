import { NextRequest, NextResponse } from "next/server";
import { requireSessionAndDevice } from "@/lib/authGuard";
import { PLANS, type PlanId } from "@/lib/config";
import { getPool } from "@/lib/db";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) return auth.res;

  const pool = getPool();

  const keysRes = await pool.query<{
    id: string;
    key_prefix: string;
    plan: PlanId;
    status: string;
    expires_at: Date | null;
    bound_device_hash: string | null;
    device_label: string | null;
  }>(
    `SELECT k.id, k.key_prefix, k.plan, k.status, k.expires_at,
            b.device_hash AS bound_device_hash, d.device_label
     FROM keys k
     LEFT JOIN bindings b ON b.key_id = k.id AND b.active = TRUE
     LEFT JOIN devices d ON d.id = b.device_id
     WHERE k.owner_account_id = $1
     ORDER BY k.created_at DESC`,
    [auth.ctx.accountId]
  );

  const devicesRes = await pool.query<{
    id: string;
    device_hash: string;
    device_label: string;
    last_seen_at: Date;
  }>(
    `SELECT id, device_hash, device_label, last_seen_at
     FROM devices
     WHERE account_id = $1
     ORDER BY last_seen_at DESC`,
    [auth.ctx.accountId]
  );

  const activeForThisDevice = keysRes.rows.find(
    (k) =>
      k.status === "active" &&
      k.bound_device_hash === auth.ctx.deviceHash &&
      k.expires_at !== null &&
      k.expires_at.getTime() > Date.now()
  );

  const plan = activeForThisDevice?.plan ?? null;
  const expiresAt = activeForThisDevice?.expires_at?.toISOString() ?? null;
  const features = plan ? PLANS[plan].features : [];

  return NextResponse.json(
    {
      email: auth.ctx.email,
      plan,
      expiresAt,
      features,
      keys: keysRes.rows.map((k) => ({
        id: k.id,
        prefix: k.key_prefix,
        plan: k.plan,
        status: k.status,
        expiresAt: k.expires_at?.toISOString() ?? null,
        boundDeviceLabel: k.device_label,
      })),
      devices: devicesRes.rows.map((d) => ({
        id: d.id,
        label: d.device_label,
        isCurrent: d.device_hash === auth.ctx.deviceHash,
        lastSeenAt: d.last_seen_at.toISOString(),
      })),
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
