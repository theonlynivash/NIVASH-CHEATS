import Link from "next/link";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function KeyLookupPage({
  searchParams,
}: {
  searchParams: Promise<{ orderId?: string; email?: string }>;
}) {
  const sp = await searchParams;
  const orderId = sp.orderId?.trim() ?? "";
  const email = sp.email?.trim() ?? "";

  let lookupResult: {
    status: string;
    plan: string;
    keyPrefix: string | null;
    keyStatus: string | null;
  } | null = null;

  if (orderId && email) {
    try {
      const res = await getPool().query<{
        status: string;
        plan: string;
        key_prefix: string | null;
        key_status: string | null;
      }>(
        `SELECT o.status, o.plan, k.key_prefix, k.status AS key_status
         FROM orders o
         LEFT JOIN keys k ON k.order_id = o.id
         WHERE o.id::text = $1 AND LOWER(o.email) = LOWER($2)
         LIMIT 1`,
        [orderId, email]
      );
      const row = res.rows[0];
      if (row) {
        lookupResult = {
          status: row.status,
          plan: row.plan,
          keyPrefix: row.key_prefix,
          keyStatus: row.key_status,
        };
      }
    } catch {
      lookupResult = null;
    }
  }

  return (
    <>
      <h1>Look Up Order &amp; Key</h1>
      <p className="muted">
        Enter your Order ID and account email to check order status. Full keys are sent to your
        email and visible in <Link href="/account">Account</Link> when signed in.
      </p>

      <form method="GET" action="/key" className="card">
        <label htmlFor="orderId">Order ID</label>
        <input id="orderId" name="orderId" type="text" defaultValue={orderId} required />

        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" defaultValue={email} required />

        <button type="submit" className="btn">
          Check Order
        </button>
      </form>

      {orderId && email ? (
        <div className="card">
          {lookupResult ? (
            <>
              <p>
                <strong>Order Status:</strong> {lookupResult.status}
              </p>
              <p>
                <strong>Plan:</strong> {lookupResult.plan}
              </p>
              <p>
                <strong>Key Prefix:</strong>{" "}
                {lookupResult.keyPrefix ? <code>{lookupResult.keyPrefix}</code> : "Pending"} (
                {lookupResult.keyStatus ?? "—"})
              </p>
            </>
          ) : (
            <p>No matching order found for that Order ID and email.</p>
          )}
        </div>
      ) : null}
    </>
  );
}
