import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionAndDevice } from "@/lib/authGuard";
import { PLANS, type PaidPlanId, type SupportedCurrency } from "@/lib/config";
import { getPool } from "@/lib/db";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) {
    return NextResponse.redirect(new URL("/login?next=/checkout", req.url), 303);
  }

  let planRaw = "weekly";
  let currencyRaw = "INR";
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    const json = (await req.json()) as { plan?: string; currency?: string };
    planRaw = json.plan ?? "weekly";
    currencyRaw = json.currency ?? "INR";
  } else {
    const fd = await req.formData();
    planRaw = String(fd.get("plan") ?? "weekly");
    currencyRaw = String(fd.get("currency") ?? "INR");
  }

  const plan: PaidPlanId = planRaw === "monthly" ? "monthly" : "weekly";
  const currency: SupportedCurrency = currencyRaw === "USD" ? "USD" : "INR";
  const provider = currency === "INR" ? "razorpay" : "paddle";
  const amountMinor = PLANS[plan].pricesMinor[currency];
  const providerOrderId = `ord_${randomUUID().replace(/-/g, "")}`;

  const res = await getPool().query<{ id: string }>(
    `INSERT INTO orders (account_id, provider, provider_order_id, email, plan, currency, amount_minor, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
     RETURNING id`,
    [auth.ctx.accountId, provider, providerOrderId, auth.ctx.email, plan, currency, amountMinor]
  );
  const orderId = res.rows[0]?.id ?? "";

  if (provider === "razorpay" && process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    const authHeader = Buffer.from(
      `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`,
      "utf8"
    ).toString("base64");
    const rzpResp = await fetch("https://api.razorpay.com/v1/payment_links", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: amountMinor,
        currency: "INR",
        description: `${PLANS[plan].label} (Single-Device)`,
        reference_id: providerOrderId,
        customer: { email: auth.ctx.email },
        callback_url: `${req.nextUrl.origin}/success?orderId=${encodeURIComponent(orderId)}`,
        callback_method: "get",
      }),
    });
    if (rzpResp.ok) {
      const linkData = (await rzpResp.json()) as { short_url?: string };
      if (linkData.short_url) {
        return NextResponse.redirect(linkData.short_url, 303);
      }
    }
  }

  return NextResponse.redirect(
    new URL(`/success?orderId=${encodeURIComponent(orderId)}`, req.url),
    303
  );
}
