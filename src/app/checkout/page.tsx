import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { PLANS, type PaidPlanId, type SupportedCurrency } from "@/lib/config";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function CheckoutPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; currency?: string }>;
}) {
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!rawSession) {
    redirect("/login?next=/checkout");
  }

  const sessRes = await getPool().query<{ account_id: string; email: string }>(
    `SELECT ds.account_id, a.email
     FROM device_sessions ds
     JOIN accounts a ON a.id = ds.account_id
     WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()`,
    [sha256Hex(rawSession)]
  );
  const sess = sessRes.rows[0];
  if (!sess) {
    redirect("/login?next=/checkout");
  }

  const sp = await searchParams;
  const plan: PaidPlanId = sp.plan === "monthly" ? "monthly" : "weekly";
  const currency: SupportedCurrency = sp.currency === "USD" ? "USD" : "INR";
  const planSpec = PLANS[plan];
  const priceDisplay =
    currency === "INR"
      ? `₹${(planSpec.pricesMinor.INR / 100).toFixed(0)} INR`
      : `$${(planSpec.pricesMinor.USD / 100).toFixed(2)} USD`;

  return (
    <>
      <h1>Checkout</h1>
      <p className="muted">Signed in as {sess.email}</p>

      <form action="/api/v1/checkout/create" method="POST" className="card">
        <label htmlFor="plan">Plan</label>
        <select id="plan" name="plan" defaultValue={plan}>
          <option value="weekly">
            Weekly Key (7 days) — ₹{PLANS.weekly.pricesMinor.INR / 100} INR / $
            {(PLANS.weekly.pricesMinor.USD / 100).toFixed(2)} USD
          </option>
          <option value="monthly">
            Monthly Key (30 days) — ₹{PLANS.monthly.pricesMinor.INR / 100} INR / $
            {(PLANS.monthly.pricesMinor.USD / 100).toFixed(2)} USD
          </option>
        </select>

        <label htmlFor="currency">Currency &amp; Processor</label>
        <select id="currency" name="currency" defaultValue={currency}>
          <option value="INR">INR (Razorpay — UPI, Cards, Netbanking)</option>
          <option value="USD">USD (Paddle — International Cards)</option>
        </select>

        <p>
          <strong>Order Summary:</strong> {planSpec.label} · {priceDisplay} · One-time, no
          auto-renew, single-device.
        </p>

        <p className="muted">
          By continuing you agree to our <Link href="/terms">Terms of Service</Link> (including the
          ban risk and no-guarantee clauses) and <Link href="/refund">Refund Policy</Link>.
        </p>

        <button type="submit" className="btn">
          Proceed to Payment
        </button>
      </form>
    </>
  );
}
