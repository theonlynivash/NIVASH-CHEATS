import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authError, requireSessionAndDevice, verifyKeyFourWay } from "@/lib/authGuard";
import { withTransaction } from "@/lib/db";
import { verifyTokenV2 } from "@/lib/tokens";

const DeactivateSchema = z.object({
  token: z.string().min(20),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON", message: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = DeactivateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input" },
      { status: 400 }
    );
  }

  const tokenPayload = verifyTokenV2(parsed.data.token);
  if (!tokenPayload) {
    return authError("SESSION_INVALID", "Invalid token", 401);
  }

  const auth = await requireSessionAndDevice(req, tokenPayload.d);
  if (!auth.ok) return auth.res;

  const fourWay = await verifyKeyFourWay(tokenPayload.k, auth.ctx);
  if (!fourWay.ok) return fourWay.res;

  await withTransaction(async (client) => {
    await client.query(
      `UPDATE bindings SET active = FALSE WHERE key_id = $1 AND device_hash = $2`,
      [fourWay.key.keyId, auth.ctx.deviceHash]
    );
    await client.query(
      `INSERT INTO audit_logs (event_type, account_id, key_id, device_hash)
       VALUES ('KEY_DEACTIVATED', $1, $2, $3)`,
      [auth.ctx.accountId, fourWay.key.keyId, auth.ctx.deviceHash]
    );
  });

  return NextResponse.json({ ok: true }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
