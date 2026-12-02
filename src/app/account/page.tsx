import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { PLANS, type PlanId } from "@/lib/config";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AccountPage() {
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!rawSession) {
    redirect("/login?next=/account");
  }

  const pool = getPool();
  const sessRes = await pool.query<{
    account_id: string;
    email: string;
    display_name: string;
    device_hash: string;
  }>(
    `SELECT ds.account_id, a.email, a.display_name, d.device_hash
     FROM device_sessions ds
     JOIN accounts a ON a.id = ds.account_id
     JOIN devices d ON d.id = ds.device_id
     WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()`,
    [sha256Hex(rawSession)]
  );

  const sess = sessRes.rows[0];
  if (!sess) {
    redirect("/login?next=/account");
  }

  const keysRes = await pool.query<{
    id: string;
    key_prefix: string;
    plan: PlanId;
    status: string;
    expires_at: Date | null;
    device_label: string | null;
  }>(
    `SELECT k.id, k.key_prefix, k.plan, k.status, k.expires_at, d.device_label
     FROM keys k
     LEFT JOIN bindings b ON b.key_id = k.id AND b.active = TRUE
     LEFT JOIN devices d ON d.id = b.device_id
     WHERE k.owner_account_id = $1
     ORDER BY k.created_at DESC`,
    [sess.account_id]
  );

  const devicesRes = await pool.query<{
    id: string;
    device_label: string;
    last_seen_at: Date;
  }>(
    `SELECT id, device_label, last_seen_at
     FROM devices
     WHERE account_id = $1
     ORDER BY last_seen_at DESC`,
    [sess.account_id]
  );

  const activeKey = keysRes.rows.find(
    (k) => k.status === "active" && k.expires_at && k.expires_at.getTime() > Date.now()
  );
  const features = activeKey ? PLANS[activeKey.plan].features : [];

  return (
    <>
      <h1>Account</h1>
      <div className="card">
        <p>
          <strong>Email:</strong> {sess.email}
        </p>
        <p>
          <strong>Active Plan:</strong> {activeKey ? activeKey.plan.toUpperCase() : "None"}
        </p>
        <p>
          <strong>Expires:</strong>{" "}
          {activeKey?.expires_at ? activeKey.expires_at.toISOString() : "—"}
        </p>
        <p>
          <strong>Included Features:</strong>{" "}
          {features.length > 0 ? features.join(", ") : "None"}
        </p>
      </div>

      <h2>Devices</h2>
      <div className="card">
        {devicesRes.rows.length === 0 ? (
          <p className="muted">No devices registered.</p>
        ) : (
          <ul>
            {devicesRes.rows.map((d) => (
              <li key={d.id}>
                {d.device_label} — last seen {d.last_seen_at.toISOString().slice(0, 10)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <h2>Keys</h2>
      <div className="card">
        {keysRes.rows.length === 0 ? (
          <p className="muted">No keys yet.</p>
        ) : (
          <ul>
            {keysRes.rows.map((k) => (
              <li key={k.id}>
                <code>{k.key_prefix}</code> · {k.plan} · <strong>{k.status}</strong>
                {k.device_label ? ` · ${k.device_label}` : ""}
              </li>
            ))}
          </ul>
        )}
        <div className="row-actions">
          <Link href="/checkout" className="btn">
            Buy a key
          </Link>
        </div>
      </div>

      <div className="row-actions">
        <form action="/api/v1/auth/revoke-all" method="POST">
          <button type="submit" className="btn btn-secondary">
            Sign out everywhere
          </button>
        </form>
      </div>
    </>
  );
}
