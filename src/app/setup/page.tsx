import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function SetupPage() {
  let latest: { version_name: string; download_url: string; release_notes: string } | null = null;
  try {
    const res = await getPool().query<{
      version_name: string;
      download_url: string;
      release_notes: string;
    }>(
      `SELECT version_name, download_url, release_notes
       FROM app_releases
       ORDER BY version_code DESC, created_at DESC
       LIMIT 1`
    );
    latest = res.rows[0] ?? null;
  } catch {
    latest = null;
  }

  return (
    <>
      <h1>Setup</h1>
      <p className="muted">Five steps from install to your first overlay button.</p>

      {latest?.download_url ? (
        <div className="card">
          <h2>Latest Release: v{latest.version_name}</h2>
          {latest.release_notes ? <p className="muted">{latest.release_notes}</p> : null}
          <a href={latest.download_url} className="btn">
            Download APK (v{latest.version_name})
          </a>
        </div>
      ) : null}

      <ol>
        <li>Install the APK on your Android phone.</li>
        <li>Grant overlay permission (&ldquo;Display over other apps&rdquo;).</li>
        <li>Grant root access (for uinput multi-touch) or enable the Touch Service in Accessibility.</li>
        <li>Disable battery optimisation for the app so the overlay service is not killed.</li>
        <li>Enter your access key, place transparent macro triggers, and play.</li>
      </ol>
    </>
  );
}
