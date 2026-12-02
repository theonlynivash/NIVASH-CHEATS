export default function SetupPage() {
  return (
    <>
      <h1>Setup</h1>
      <p className="muted">Five steps from install to your first overlay button.</p>
      <ol>
        <li>Install the APK on your Android phone.</li>
        <li>Grant overlay permission (&ldquo;Display over other apps&rdquo;).</li>
        <li>Grant root access (for uinput multi-touch) or enable the Accessibility service.</li>
        <li>Disable battery optimisation for the app so the overlay service is not killed.</li>
        <li>Sign in with Google, claim your 5-hour free trial, and place your buttons.</li>
      </ol>
    </>
  );
}
