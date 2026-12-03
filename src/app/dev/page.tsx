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

  const [statsRes, buyersRes, reportsRes, releasesRes] = await Promise.all([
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
    }>(
      `SELECT id::text, event_type, created_at
       FROM audit_logs
       ORDER BY id DESC
       LIMIT 50`
    ),
    pool.query<{
      id: string;
      version_code: number;
      version_name: string;
      download_url: string;
      release_notes: string;
      force_update: boolean;
      created_at: Date;
    }>(
      `SELECT id, version_code, version_name, download_url, release_notes, force_update, created_at
       FROM app_releases
       ORDER BY version_code DESC, created_at DESC
       LIMIT 20`
    ).catch(() => ({ rows: [] })),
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
        <a href="/dev?tab=releases" className={tab === "releases" ? "btn" : "btn btn-secondary"}>
          Releases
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

      {tab === "releases" ? (
        <>
          <form action="/api/v1/version" method="POST" className="card">
            <h2>Publish New App Version</h2>
            <label htmlFor="versionCode">Version Code (integer, e.g. 2)</label>
            <input id="versionCode" name="versionCode" type="number" min={1} defaultValue={2} required />

            <label htmlFor="versionName">Version Name (e.g. 2.1)</label>
            <input id="versionName" name="versionName" type="text" defaultValue="2.1" required />

            <label htmlFor="downloadUrl">APK Download URL (https://...)</label>
            <input id="downloadUrl" name="downloadUrl" type="url" required />

            <label htmlFor="releaseNotes">Release Notes</label>
            <input id="releaseNotes" name="releaseNotes" type="text" placeholder="Bug fixes and macro improvements" />

            <label className="check-item">
              <input type="checkbox" name="forceUpdate" />
              <span>Force update (users must update before using older build)</span>
            </label>

            <button type="submit" className="btn">
              Publish Release
            </button>
          </form>

          <div className="card">
            <h2>Published Releases</h2>
            {releasesRes.rows.length === 0 ? (
              <p className="muted">No releases published yet.</p>
            ) : (
              <ul>
                {releasesRes.rows.map((rel) => (
                  <li key={rel.id}>
                    <strong>v{rel.version_name}</strong> (code {rel.version_code}){" "}
                    {rel.force_update ? "· FORCED " : ""}·{" "}
                    <a href={rel.download_url}>Download APK</a> ·{" "}
                    <span className="muted">{rel.release_notes}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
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
