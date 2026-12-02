export default function FaqPage() {
  return (
    <>
      <h1>Frequently Asked Questions</h1>

      <h2>Does it need root?</h2>
      <p>
        No, but non-rooted phones run in Accessibility mode: gestures are serialized (~40–80 ms
        latency) and multi-finger chords or indefinite holds are disabled. Rooted phones use{" "}
        <code>/dev/uinput</code> for true multi-touch.
      </p>

      <h2>Why did aim assist stop working after a game update?</h2>
      <p>
        Memory-read assist relies on memory offsets matched to a specific game build. When the game
        updates, those offsets change and stop resolving. Touch macros and overlay buttons do not
        read game memory and keep working.
      </p>

      <h2>Can I use one key on two phones?</h2>
      <p>
        No. Each key binds to one device (derived from your phone&apos;s SSAID and hardware model).
        Reinstalling the app on the same phone keeps working without using a rebind. However, a{" "}
        <strong>factory reset</strong> changes SSAID and counts as a rebind (one rebind per 30 days).
        Note also that debug and release builds have different SSAIDs on Android 8+.
      </p>

      <h2>How do refunds work?</h2>
      <p>
        See our <a href="/refund">Refund Policy</a>. Issuing a refund immediately revokes the key,
        its device binding, and all active tokens.
      </p>

      <h2>What happens when the 5-hour trial expires?</h2>
      <p>
        The overlay locks and stops injecting touches. Your recorded macros and saved button layouts
        remain on your phone so nothing is lost if you activate a paid key later.
      </p>
    </>
  );
}
