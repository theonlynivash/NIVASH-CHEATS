import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withTransaction } from "@/lib/db";

const RevokeSchema = z.object({
  keyId: z.string().uuid(),
  reason: z.string().trim().min(1).max(200),
});

function isAuthorizedAdmin(req: NextRequest): boolean {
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
  if (!isAuthorizedAdmin(req)) {
    return NextResponse.json({ error: "UNAUTHORIZED", message: "Admin auth required" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = RevokeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const revoked = await withTransaction(async (client) => {
    const keyRes = await client.query<{ id: string; owner_account_id: string }>(
      `UPDATE keys
       SET status = 'revoked', revoked_reason = $2
       WHERE id = $1
       RETURNING id, owner_account_id`,
      [parsed.data.keyId, parsed.data.reason]
    );
    const row = keyRes.rows[0];
    if (!row) return false;

    await client.query(`UPDATE bindings SET active = FALSE WHERE key_id = $1`, [row.id]);
    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, meta_json)
       VALUES ('ADMIN_KEY_REVOKED', $1, $2, $3::jsonb)`,
      [row.owner_account_id, row.id, JSON.stringify({ reason: parsed.data.reason })]
    );
    return true;
  });

  if (!revoked) {
    return NextResponse.json({ error: "KEY_NOT_FOUND", message: "Key not found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, keyId: parsed.data.keyId }, { status: 200 });
}
