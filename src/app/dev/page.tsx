import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { DEVELOPER_EMAIL } from "@/lib/config";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DeveloperDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!rawSession) {
    notFound();
  }

  const pool = getPool();
  const sessRes = await pool.query<{ email: string }>(
    `SELECT a.email
     FROM device_sessions ds
     JOIN accounts a ON a.id = ds.account_id
     WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()`,
    [sha256Hex(rawSession)]
  );
  const email = sessRes.rows[0]?.email?.toLowerCase();
  if (email !== DEVELOPER_EMAIL) {
    notFound();
  }

  const sp = await searchParams;
  const tab = sp.tab ?? "stats";

  const [statsRes, buyersRes, reportsRes] = await Promise.all([
    pool.query<{
      total_accounts: string;
      active_keys: string;
      paid_orders: string;
      revenue_inr_minor: string;
    }>(
      `SELECT
         (SELECT COUNT(*) FROM accounts)::text AS total_accounts,
         (SELECT COUNT(*) FROM keys WHERE status = 'active' AND expires_at > NOW())::text AS active_keys,
         (SELECT COUNT(*) FROM orders WHERE status = 'paid')::text AS paid_orders,
         (SELECT COALESCE(SUM(amount_minor), 0) FROM orders WHERE status = 'paid' AND currency = 'INR')::text AS revenue_inr_minor`
    ),
    pool.query<{
      id: string;
      email: string;
      plan: string;
      currency: string;
      amount_minor: number;
      status: string;
      created_at: Date;
    }>(
      `SELECT id, email, plan, currency, amount_minor, status, created_at
       FROM orders
       ORDER BY created_at DESC
       LIMIT 50`
    ),
    pool.query<{
      id: string;
      event_type: string;
      created_at: Date;
      meta_json: Record<string, unknown>;
    }>(
      `SELECT id::text, event_type, created_at, meta_json
       FROM audit_logs
       ORDER BY id DESC
       LIMIT 50`
    ),
  ]);

  const stats = statsRes.rows[0];

  return (
    <>
      <div className="step-pill">Private Developer Console · {DEVELOPER_EMAIL}</div>
      <h1>Developer Dashboard</h1>

      <div className="row-actions">
        <a href="/dev?tab=stats" className={tab === "stats" ? "btn" : "btn btn-secondary"}>
          Stats
        </a>
        <a href="/dev?tab=buyers" className={tab === "buyers" ? "btn" : "btn btn-secondary"}>
          Buyers
        </a>
        <a href="/dev?tab=reports" className={tab === "reports" ? "btn" : "btn btn-secondary"}>
          Reports
        </a>
        <a href="/dev?tab=reviews" className={tab === "reviews" ? "btn" : "btn btn-secondary"}>
          Reviews
        </a>
      </div>

      {tab === "stats" ? (
        <div className="grid-2">
          <div className="card">
            <h2>Accounts</h2>
            <p>{stats?.total_accounts ?? "0"}</p>
          </div>
          <div className="card">
            <h2>Active Keys</h2>
            <p>{stats?.active_keys ?? "0"}</p>
          </div>
          <div className="card">
            <h2>Paid Orders</h2>
            <p>{stats?.paid_orders ?? "0"}</p>
          </div>
          <div className="card">
            <h2>INR Revenue</h2>
            <p>₹{((Number(stats?.revenue_inr_minor ?? "0")) / 100).toFixed(2)}</p>
          </div>
        </div>
      ) : null}

      {tab === "buyers" ? (
        <div className="card">
          <h2>Buyers &amp; Orders</h2>
          {buyersRes.rows.length === 0 ? (
            <p className="muted">No orders yet.</p>
          ) : (
            <ul>
              {buyersRes.rows.map((o) => (
                <li key={o.id}>
                  <code>{o.id.slice(0, 8)}</code> · {o.email} · {o.plan} · {o.currency}{" "}
                  {(o.amount_minor / 100).toFixed(2)} · <strong>{o.status}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {tab === "reports" ? (
        <div className="card">
          <h2>Audit &amp; System Reports</h2>
          {reportsRes.rows.length === 0 ? (
            <p className="muted">No audit events recorded.</p>
          ) : (
            <ul>
              {reportsRes.rows.map((r) => (
                <li key={r.id}>
                  <strong>{r.event_type}</strong> · {r.created_at.toISOString()}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {tab === "reviews" ? (
        <div className="card">
          <h2>Reviews &amp; Feedback</h2>
          <p className="muted">No user reviews submitted yet.</p>
        </div>
      ) : null}
    </>
  );
}
