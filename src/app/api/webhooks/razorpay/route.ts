import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PLANS, type PaidPlanId } from "@/lib/config";
import { withTransaction } from "@/lib/db";
import { sendKeyEmail } from "@/lib/email";
import { generateLicenseKey, hashKey, keyPrefix } from "@/lib/keys";

function verifyRazorpaySignature(rawBody: string, sigHeader: string | null): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !sigHeader) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(sigHeader.trim(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const sig = req.headers.get("x-razorpay-signature");
  if (!verifyRazorpaySignature(rawBody, sig)) {
    return NextResponse.json({ error: "INVALID_SIGNATURE" }, { status: 401 });
  }

  let event: {
    event?: string;
    payload?: {
      payment?: { entity?: { notes?: { reference_id?: string }; order_id?: string } };
      payment_link?: { entity?: { reference_id?: string } };
      refund?: { entity?: { payment_id?: string; notes?: { reference_id?: string } } };
    };
  };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const referenceId =
    event.payload?.payment_link?.entity?.reference_id ??
    event.payload?.payment?.entity?.notes?.reference_id ??
    event.payload?.payment?.entity?.order_id ??
    event.payload?.refund?.entity?.notes?.reference_id;

  if (!referenceId) {
    return NextResponse.json({ ok: true, ignored: "no_reference_id" }, { status: 200 });
  }

  if (event.event === "payment.captured" || event.event === "payment_link.paid") {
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
         WHERE provider = 'razorpay' AND provider_order_id = $1
         FOR UPDATE`,
        [referenceId]
      );
      const ord = ordRes.rows[0];
      if (!ord || ord.status === "paid" || ord.status === "refunded") {
        return null;
      }

      await client.query(`UPDATE orders SET status = 'paid', paid_at = NOW() WHERE id = $1`, [ord.id]);
      const keyRes = await client.query<{ id: string }>(
        `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, order_id, status)
         VALUES ($1, $2, $3, $4, $5, 'unused')
         RETURNING id`,
        [ord.account_id, hashed, prefix, ord.plan, ord.id]
      );
      await client.query(
        `INSERT INTO audit_logs (event_type, account_id, order_id, key_id)
         VALUES ('ORDER_PAID_KEY_ISSUED', $1, $2, $3)`,
        [ord.account_id, ord.id, keyRes.rows[0]?.id ?? null]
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

  if (event.event === "refund.created") {
    await withTransaction(async (client) => {
      const ordRes = await client.query<{ id: string; account_id: string }>(
        `UPDATE orders
         SET status = 'refunded', refunded_at = NOW()
         WHERE provider = 'razorpay' AND provider_order_id = $1 AND status <> 'refunded'
         RETURNING id, account_id`,
        [referenceId]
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
