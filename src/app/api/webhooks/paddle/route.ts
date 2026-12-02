import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PLANS, type PaidPlanId } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { sendKeyEmail } from "@/lib/email";
import { generateLicenseKey, hashKey, keyPrefix } from "@/lib/keys";

function verifyPaddleSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.PADDLE_WEBHOOK_SECRET;
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(";").map((kv) => kv.split("=") as [string, string]));
  const ts = parts.ts;
  const h1 = parts.h1;
  if (!ts || !h1) return false;
  const expected = createHmac("sha256", secret).update(`${ts}:${rawBody}`, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(h1.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const sig = req.headers.get("paddle-signature");
  if (!verifyPaddleSignature(rawBody, sig)) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }

  let event: {
    event_type?: string;
    data?: {
      custom_data?: { provider_order_id?: string };
      action?: string;
    };
  };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const refId = event.data?.custom_data?.provider_order_id;
  if (!refId) {
    return NextResponse.json({ ok: true, ignored: "no_provider_order_id" }, { status: 200 });
  }

  if (event.event_type === "transaction.completed") {
    const rawKey = generateLicenseKey();
    const hashed = hashKey(rawKey);
    const prefix = keyPrefix(rawKey);

    const issued = await withTransaction(async (client) => {
      const ordRes = await client.query<{
        id: string;
        account_id: string;
        email: string;
        plan: PaidPlanId;
        status: string;
      }>(
        `SELECT id, account_id, email, plan, status
         FROM orders
         WHERE provider = 'paddle' AND provider_order_id = $1
         FOR UPDATE`,
        [refId]
      );
      const ord = ordRes.rows[0];
      if (!ord || ord.status === "paid" || ord.status === "refunded") return null;

      await client.query(`UPDATE orders SET status = 'paid', paid_at = NOW() WHERE id = $1`, [ord.id]);
      await client.query(
        `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, order_id, status)
         VALUES ($1, $2, $3, $4, $5, 'unused')`,
        [ord.account_id, hashed, prefix, ord.plan, ord.id]
      );
      await client.query(
        `INSERT INTO audit_logs (event_type, account_id, order_id)
         VALUES ('ORDER_PAID_KEY_ISSUED', $1, $2)`,
        [ord.account_id, ord.id]
      );
      return ord;
    });

    if (issued) {
      await sendKeyEmail({
        to: issued.email,
        orderId: issued.id,
        planLabel: PLANS[issued.plan].label,
        licenseKey: rawKey,
      });
    }
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  if (event.event_type === "adjustment.created" && event.data?.action === "refund") {
    await withTransaction(async (client) => {
      const ordRes = await client.query<{ id: string; account_id: string }>(
        `UPDATE orders
         SET status = 'refunded', refunded_at = NOW()
         WHERE provider = 'paddle' AND provider_order_id = $1 AND status <> 'refunded'
         RETURNING id, account_id`,
        [refId]
      );
      const ord = ordRes.rows[0];
      if (!ord) return;

      const keyRes = await client.query<{ id: string }>(
        `UPDATE keys SET status = 'revoked', revoked_reason = 'refund'
         WHERE order_id = $1 RETURNING id`,
        [ord.id]
      );
      for (const k of keyRes.rows) {
        await client.query(`UPDATE bindings SET active = FALSE WHERE key_id = $1`, [k.id]);
      }
      await client.query(
        `INSERT INTO audit_logs (event_type, account_id, order_id)
         VALUES ('ORDER_REFUNDED_REVOKED', $1, $2)`,
        [ord.account_id, ord.id]
      );
    });
    return NextResponse.json({ ok: true }, { status: 200 });
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
