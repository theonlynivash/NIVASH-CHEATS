import Link from "next/link";
import { PLANS } from "@/lib/config";

export default function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ d?: string; v?: string }>;
}) {
  void searchParams;
  const weeklyInr = PLANS.weekly.pricesMinor.INR / 100;
  const monthlyInr = PLANS.monthly.pricesMinor.INR / 100;
  const weeklyUsd = (PLANS.weekly.pricesMinor.USD / 100).toFixed(2);
  const monthlyUsd = (PLANS.monthly.pricesMinor.USD / 100).toFixed(2);

  const weeklyPerDay = (weeklyInr / 7).toFixed(2);
  const monthlyPerDay = (monthlyInr / 30).toFixed(2);

  return (
    <>
      <h1>Pricing</h1>
      <p>
        One-time keys with <strong>no auto-renew</strong>.{" "}
        <strong>Each key works on one device only. Two phones means two keys.</strong> One
        self-serve device rebind is allowed per 30 days.
      </p>

      <div className="grid-2">
        <div className="card">
          <h2>Weekly Key (7 days)</h2>
          <p>
            <strong>₹{weeklyInr} INR</strong> / 7 days (${weeklyUsd} USD / 7 days)
          </p>
          <p className="muted">₹{weeklyPerDay} INR/day</p>
          <ul>
            <li>Two-layer overlay &amp; macro recording</li>
            <li>Humanized Bezier &amp; timing playback</li>
            <li>Multi-touch chords (requires root / INJECT_EVENTS)</li>
          </ul>
          <Link href="/checkout?plan=weekly" className="btn">
            Buy Weekly (₹{weeklyInr})
          </Link>
        </div>

        <div className="card">
          <h2>Monthly Key (30 days)</h2>
          <p>
            <strong>₹{monthlyInr} INR</strong> / 30 days (${monthlyUsd} USD / 30 days)
          </p>
          <p className="muted">₹{monthlyPerDay} INR/day — saves 37% per day vs Weekly</p>
          <ul>
            <li>Everything in Weekly</li>
            <li>Per-game profile sync across reinstalls</li>
            <li>24-hour offline grace window</li>
          </ul>
          <Link href="/checkout?plan=monthly" className="btn">
            Buy Monthly (₹{monthlyInr})
          </Link>
        </div>
      </div>

      <section className="card">
        <h2>What the app cannot do</h2>
        <ul>
          <li>Cannot run multi-finger chords or indefinite holds without root (`uinput`) or `INJECT_EVENTS`.</li>
          <li>Cannot survive a factory reset without using your 30-day device rebind.</li>
          <li>Cannot guarantee memory-read assist offsets after any game patch.</li>
          <li>Cannot share one key across two phones simultaneously.</li>
        </ul>
      </section>
    </>
  );
}
