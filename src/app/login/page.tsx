import Link from "next/link";

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  void searchParams;
  return (
    <>
      <h1>Sign in with Google</h1>
      <p>
        Accounts use Google Sign-In only — there is no password field. Your email is used for
        receipts and support only.
      </p>
      <div className="card">
        <p>
          <strong>Web OAuth / Credential Manager</strong>
        </p>
        <p className="muted">
          To complete Google Sign-In on the web, configure <code>GOOGLE_WEB_CLIENT_ID</code> and
          submit a verified Google ID token to <code>POST /api/v1/auth/google</code> with a
          device-bound nonce from <code>GET /api/v1/auth/nonce</code>.
        </p>
        <div className="row-actions">
          <Link href="/account" className="btn btn-secondary">
            Go to Account
          </Link>
        </div>
      </div>
    </>
  );
}
