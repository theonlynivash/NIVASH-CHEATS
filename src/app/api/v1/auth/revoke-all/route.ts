import { NextRequest, NextResponse } from "next/server";
import { requireSessionAndDevice, SESSION_COOKIE_NAME } from "@/lib/authGuard";
import { getPool } from "@/lib/db";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) return auth.res;

  await getPool().query(
    `UPDATE device_sessions SET revoked_at = NOW() WHERE account_id = $1 AND revoked_at IS NULL`,
    [auth.ctx.accountId]
  );

  const res = NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
