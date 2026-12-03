import { cookies } from "next/headers";
import Link from "next/link";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { PLANS } from "@/lib/config";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();

  let activeInfo: { email: string; plan: string | null; expiresAt: Date | null } | null = null;
  if (rawSession) {
    try {
      const res = await getPool().query<{
        email: string;
        plan: string | null;
        expires_at: Date | null;
      }>(
        `SELECT a.email, k.plan, k.expires_at
         FROM device_sessions ds
         JOIN accounts a ON a.id = ds.account_id
         LEFT JOIN keys k ON k.owner_account_id = a.id AND k.status = 'active' AND k.expires_at > NOW()
         WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()
         ORDER BY k.expires_at DESC NULLS LAST
         LIMIT 1`,
        [sha256Hex(rawSession)]
      );
      const row = res.rows[0];
      if (row) {
        activeInfo = { email: row.email, plan: row.plan, expiresAt: row.expires_at };
      }
    } catch {
      activeInfo = null;
    }
  }

  return (
    <>
      <h1>Sign in with Google</h1>
      <p className="muted">
        Accounts use Google Sign-In only — there is no password field. Email is used for receipts
        and support only.
      </p>

      <div className="card">
        {activeInfo ? (
          <>
            <p>
              <strong>Signed in:</strong> {activeInfo.email}
            </p>
            <p>
              <strong>Plan:</strong>{" "}
              {activeInfo.plan ? activeInfo.plan.toUpperCase() : "Free Tier / No Active Key"}
            </p>
            <p>
              <strong>Ends on:</strong>{" "}
              {activeInfo.expiresAt ? activeInfo.expiresAt.toISOString().slice(0, 10) : "—"}
            </p>
            <div className="row-actions">
              <Link href="/account" className="btn">
                Go to Account
              </Link>
              <Link href="/pricing" className="btn btn-secondary">
                View Plans
              </Link>
            </div>
          </>
        ) : (
          <>
            <form action="/api/v1/auth/preview" method="POST">
              <button type="submit" className="btn">
                G · Sign in with Google
              </button>
            </form>
            <p className="muted">
              Plans: Free Tier (5 hours) · Weekly (₹{PLANS.weekly.pricesMinor.INR / 100}) ·
              Monthly (₹{PLANS.monthly.pricesMinor.INR / 100})
            </p>
          </>
        )}
      </div>
    </>
  );
}
