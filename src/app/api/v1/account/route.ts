import { NextRequest, NextResponse } from "next/server";
import { requireSessionAndDevice, SESSION_COOKIE_NAME } from "@/lib/authGuard";
import { withTransaction } from "@/lib/db";

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) return auth.res;

  const exported = await withTransaction(async (client) => {
    const keysRes = await client.query<{ key_prefix: string; plan: string; status: string }>(
      `SELECT key_prefix, plan, status FROM keys WHERE owner_account_id = $1`,
      [auth.ctx.accountId]
    );
    const ordersRes = await client.query<{
      id: string;
      plan: string;
      currency: string;
      amount_minor: number;
      status: string;
      created_at: Date;
    }>(
      `SELECT id, plan, currency, amount_minor, status, created_at
       FROM orders WHERE account_id = $1`,
      [auth.ctx.accountId]
    );

    const snapshot = {
      email: auth.ctx.email,
      exportedAt: new Date().toISOString(),
      keys: keysRes.rows,
      orders: ordersRes.rows,
    };

    await client.query(
      `INSERT INTO audit_logs (event_type, meta_json)
       VALUES ('ACCOUNT_DELETED', $1::jsonb)`,
      [JSON.stringify({ deletedAccountId: auth.ctx.accountId })]
    );

    // Cascades to devices, device_sessions, orders, keys, bindings, key_rebinds
    await client.query(`DELETE FROM accounts WHERE id = $1`, [auth.ctx.accountId]);
    return snapshot;
  });

  const res = NextResponse.json(
    { ok: true, exported },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
