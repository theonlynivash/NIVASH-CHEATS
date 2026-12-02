import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { getPool } from "./db";

export function extractClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) {
    const first = fwd.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.headers.get("x-real-ip")?.trim() ?? "0.0.0.0";
}

export function hashIp(ip: string): string {
  const salt = process.env.IP_HASH_SALT ?? "nivash-ip-salt-dev";
  return createHash("sha256").update(`${salt}:${ip}`, "utf8").digest("hex");
}

export async function checkRateLimit(
  bucketKey: string,
  maxHits: number,
  windowSec: number
): Promise<boolean> {
  const pool = getPool();
  const res = await pool.query<{ hit_count: number }>(
    `INSERT INTO rate_limits (bucket_key, window_start, hit_count)
     VALUES ($1, NOW(), 1)
     ON CONFLICT (bucket_key) DO UPDATE
       SET hit_count = CASE
         WHEN rate_limits.window_start + ($2::int * INTERVAL '1 second') <= NOW() THEN 1
         ELSE rate_limits.hit_count + 1
       END,
       window_start = CASE
         WHEN rate_limits.window_start + ($2::int * INTERVAL '1 second') <= NOW() THEN NOW()
         ELSE rate_limits.window_start
       END
     RETURNING hit_count`,
    [bucketKey, windowSec]
  );
  const hits = res.rows[0]?.hit_count ?? 1;
  return hits <= maxHits;
}
