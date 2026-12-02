import Link from "next/link";
import { MEDIA_CONFIG, PLANS } from "@/lib/config";

export default function HomePage() {
  const weeklyInr = (PLANS.weekly.pricesMinor.INR / 100).toFixed(0);
  const monthlyInr = (PLANS.monthly.pricesMinor.INR / 100).toFixed(0);

  return (
    <>
      <section>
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
