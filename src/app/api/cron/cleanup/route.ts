import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { withTransaction } from "@/lib/db";

function isCronAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return false;
  const auth = req.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Daily ops job:
 *  - Expires lapsed trials & paid plans
 *  - Cleans up expired rate_limits buckets (`cleanupExpiredRateLimits`)
 *  - Cleans up expired auth_nonces
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  if (!isCronAuthorized(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const stats = await withTransaction(async (client) => {
    const expiredKeys = await client.query(
      `UPDATE keys SET status = 'expired'
       WHERE status = 'active' AND expires_at <= NOW()`
    );
    const cleanedRateLimits = await client.query(
      `DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL '1 day'`
    );
    const cleanedNonces = await client.query(
      `DELETE FROM auth_nonces WHERE expires_at < NOW() - INTERVAL '1 day'`
    );
    return {
      expiredKeys: expiredKeys.rowCount ?? 0,
      cleanedRateLimits: cleanedRateLimits.rowCount ?? 0,
      cleanedNonces: cleanedNonces.rowCount ?? 0,
    };
  });

  return NextResponse.json({ ok: true, ...stats }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
