import { isAdminCookieValid } from "@/lib/adminAuth";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const authed = await isAdminCookieValid();

  if (!authed) {
    return (
      <>
        <h1>Admin Sign-In</h1>
        <p className="muted">Single-operator magic-link authentication. No password login.</p>
        <form action="/api/admin/magic-link" method="POST" className="card">
          <button type="submit" className="btn">
            Send Magic Link to Operator Email
          </button>
        </form>
      </>
    );
  }

  const ordersRes = await getPool().query<{
    id: string;
    provider: string;
    email: string;
    plan: string;
    currency: string;
    amount_minor: number;
    status: string;
    created_at: Date;
  }>(
    `SELECT id, provider, email, plan, currency, amount_minor, status, created_at
     FROM orders
     ORDER BY created_at DESC
     LIMIT 25`
  );

  return (
    <>
      <h1>Operator Admin</h1>
      <p className="muted">Key lists are omitted from the default view by policy.</p>

      <h2>Recent Orders</h2>
      <div className="card">
        {ordersRes.rows.length === 0 ? (
          <p className="muted">No orders yet.</p>
        ) : (
          <ul>
            {ordersRes.rows.map((o) => (
              <li key={o.id}>
                <code>{o.id.slice(0, 8)}</code> · {o.provider} · {o.plan} · {o.currency}{" "}
                {(o.amount_minor / 100).toFixed(2)} · <strong>{o.status}</strong> · {o.email}
              </li>
            ))}
          </ul>
        )}
      </div>

      <h2>Force-Rebind Key</h2>
      <form action="/api/admin/keys/force-rebind" method="POST" className="card">
        <label htmlFor="keyId">Key ID (UUID)</label>
        <input id="keyId" name="keyId" type="text" required />
        <label htmlFor="reason">Reason</label>
        <input id="reason" name="reason" type="text" defaultValue="support_force_rebind" required />
        <button type="submit" className="btn">
          Clear Device Binding
        </button>
      </form>
    </>
  );
}
