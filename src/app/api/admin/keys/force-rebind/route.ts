import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAdminCookieValid } from "@/lib/adminAuth";
import { withTransaction } from "@/lib/db";

const ForceRebindSchema = z.object({
  keyId: z.string().uuid(),
  reason: z.string().trim().min(1).max(200),
});

function hasBearerSecret(req: NextRequest): boolean {
  const secret = process.env.ADMIN_API_SECRET;
  if (!secret || secret.length < 16) return false;
  const auth = req.headers.get("authorization");
  if (!auth || !auth.startsWith("Bearer ")) return false;
  const token = auth.slice(7).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  if (!hasBearerSecret(req) && !(await isAdminCookieValid())) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let body: unknown;
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    body = await req.json();
  } else {
    const fd = await req.formData();
    body = { keyId: String(fd.get("keyId") ?? ""), reason: String(fd.get("reason") ?? "support_force_rebind") };
  }

  const parsed = ForceRebindSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  await withTransaction(async (client) => {
    const bRes = await client.query<{ device_hash: string }>(
      `UPDATE bindings SET active = FALSE WHERE key_id = $1 AND active = TRUE RETURNING device_hash`,
      [parsed.data.keyId]
    );
    const oldHash = bRes.rows[0]?.device_hash ?? "none";
    await client.query(
      `INSERT INTO key_rebinds (key_id, from_device_hash, to_device_hash, reason)
       VALUES ($1, $2, 'cleared_by_admin', $3)`,
      [parsed.data.keyId, oldHash, parsed.data.reason]
    );
    await client.query(
      `INSERT INTO audit_logs (event_type, key_id, meta_json)
       VALUES ('ADMIN_FORCE_REBIND', $1, $2::jsonb)`,
      [parsed.data.keyId, JSON.stringify({ reason: parsed.data.reason })]
    );
  });

  return NextResponse.json({ ok: true, keyId: parsed.data.keyId }, { status: 200 });
}
