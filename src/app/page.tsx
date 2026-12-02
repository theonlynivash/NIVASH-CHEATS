import { cookies } from "next/headers";
import Link from "next/link";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { MEDIA_CONFIG, PLANS } from "@/lib/config";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ termsError?: string }>;
}) {
  const sp = await searchParams;
  const cookieStore = await cookies();
  const rawSession = cookieStore.get(SESSION_COOKIE_NAME)?.value?.trim();
  const termsAccepted = cookieStore.get("nivash_terms_accepted")?.value === "1";

  let signedInEmail: string | null = null;
  if (rawSession) {
    try {
      const res = await getPool().query<{ email: string }>(
        `SELECT a.email
         FROM device_sessions ds
         JOIN accounts a ON a.id = ds.account_id
         WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()`,
        [sha256Hex(rawSession)]
      );
      signedInEmail = res.rows[0]?.email ?? null;
    } catch {
      signedInEmail = null;
    }
  }

  // STEP 1: Google Sign-In Gate
  if (!signedInEmail) {
    const googleConfigured = Boolean(process.env.GOOGLE_WEB_CLIENT_ID);
    const googleAuthUrl = googleConfigured
      ? `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
          process.env.GOOGLE_WEB_CLIENT_ID ?? ""
        )}&response_type=id_token&scope=openid%20email%20profile`
      : null;

    return (
      <section className="gate-wrap">
        <div className="step-pill">Step 1 of 3 · Account Sign-In</div>
        <h1>Sign in with Google to continue</h1>
        <p className="muted">
          Keys and 5-hour trials are bound to your Google account and device. No passwords are
          created or stored.
        </p>

        <div className="card">
          {googleAuthUrl ? (
            <a href={googleAuthUrl} className="btn">
              Continue with Google
            </a>
          ) : (
            <>
              <p className="muted">
                <code>GOOGLE_WEB_CLIENT_ID</code> is not configured on this local server yet. Use
                Local Preview Sign-In below to walk through Terms &amp; Pricing.
              </p>
              <form action="/api/v1/auth/preview" method="POST">
                <button type="submit" className="btn">
                  Continue with Google (Local Preview)
                </button>
              </form>
            </>
          )}
        </div>
      </section>
    );
  }

  // STEP 2: Terms & Conditions Tick-Box Overlay
  if (!termsAccepted) {
    return (
      <section className="terms-overlay" role="dialog" aria-modal="true" aria-labelledby="terms-title">
        <div className="card terms-modal">
          <div className="step-pill">Step 2 of 3 · Required Agreement</div>
          <h1 id="terms-title">Accept Terms &amp; Conditions</h1>
          <p className="muted">Signed in as {signedInEmail}. Tick all boxes below to continue.</p>

          {sp.termsError === "1" ? (
            <div className="notice">
              <p>Please tick all three boxes before continuing.</p>
            </div>
          ) : null}

          <form action="/api/v1/terms/accept" method="POST">
            <label className="check-item">
              <input type="checkbox" name="accept_ban" required />
              <span>
                <strong>Ban risk:</strong> Using this app may cause your game account to be banned.
                It is a third-party tool, not an official one, and the game&apos;s operator can
                change what it allows at any time. Play at your own risk.
              </span>
            </label>

            <label className="check-item">
              <input type="checkbox" name="accept_guarantee" required />
              <span>
                <strong>No guarantee:</strong> The app does not work perfectly and is not guaranteed
                to work at all on your device or game version. The memory-read assist depends on
                offsets matched to a specific game build and stops working when the game updates.
                Macro and overlay features are more stable but still depend on your device and OEM.
              </span>
            </label>

            <label className="check-item">
              <input type="checkbox" name="accept_terms" required />
              <span>
                <strong>Affiliation &amp; Terms:</strong> Not affiliated with or endorsed by the
                game&apos;s publisher. I agree to the <Link href="/terms">Terms</Link>,{" "}
                <Link href="/refund">Refund Policy</Link>, and <Link href="/privacy">Privacy Policy</Link>.
              </span>
            </label>

            <div className="row-actions">
              <button type="submit" className="btn">
                Accept &amp; View App
              </button>
            </div>
          </form>
        </div>
      </section>
    );
  }

  // STEP 3: Video, Pricing, Screenshots & Features
  const weeklyInr = (PLANS.weekly.pricesMinor.INR / 100).toFixed(0);
  const monthlyInr = (PLANS.monthly.pricesMinor.INR / 100).toFixed(0);

  return (
    <>
      <section>
        <div className="step-pill">Step 3 of 3 · Signed in as {signedInEmail}</div>
        <h1>Touch-overlay buttons and gesture macros for Android</h1>
        <p>
          Record touch gestures, place custom overlay buttons over your game, and replay macros
          with timing and curve humanization.
        </p>

        <div className="row-actions">
          <Link href="/setup" className="btn">
            Start 5-hour free trial
          </Link>
          <Link href="/pricing" className="btn btn-secondary">
            Weekly ₹{weeklyInr} · Monthly ₹{monthlyInr}
          </Link>
        </div>
      </section>

      <section aria-label="Demo video">
        <div className="video-box">
          {MEDIA_CONFIG.demoVideoUrl ? (
            <video
              controls
              preload="none"
              poster="/media/demo-poster.svg"
              src={MEDIA_CONFIG.demoVideoUrl}
            />
          ) : (
            <img
              src="/media/demo-poster.svg"
              alt="Demo video poster placeholder"
              width={1280}
              height={720}
            />
          )}
        </div>
      </section>

      <section aria-label="Screenshots">
        <h2>Screenshots</h2>
        <div className="grid-3">
          <img
            className="shot-img"
            src="/media/shot-1.svg"
            alt="Two-layer overlay buttons"
            width={720}
            height={405}
            loading="lazy"
          />
          <img
            className="shot-img"
            src="/media/shot-2.svg"
            alt="Gesture recorder and humanizer"
            width={720}
            height={405}
            loading="lazy"
          />
          <img
            className="shot-img"
            src="/media/shot-3.svg"
            alt="Device-bound account license"
            width={720}
            height={405}
            loading="lazy"
          />
        </div>
      </section>

      <section>
        <h2>What it does</h2>
        <ul>
          <li>Two-layer overlay: draw-only HUD plus per-button touch windows that do not block game swipes.</li>
          <li>Normalized 0–1 coordinates so recorded macros survive screen rotation and DPI changes.</li>
          <li>Optional timing jitter and Bezier curve humanization on paid plans.</li>
          <li>Per-game button layouts with a 5% snap placement editor.</li>
        </ul>
      </section>

      <section className="notice">
        <h2>Honest limitations</h2>
        <p>
          Non-rooted phones use Android&apos;s Accessibility gesture API: gestures are serialized
          (roughly 40–80 ms latency), and simultaneous multi-finger chords or indefinite holds are
          disabled. Optional memory-read features depend on game-build offsets and break when the
          game updates.
        </p>
      </section>
    </>
  );
}
