import Link from "next/link";

export const dynamic = "force-dynamic";

export default async function SuccessPage({
  searchParams,
}: {
  searchParams: Promise<{ orderId?: string; key?: string; deviceToken?: string }>;
}) {
  const sp = await searchParams;
  const orderId = sp.orderId ?? "";
  const issuedKey = sp.key ?? "";
  const deviceToken = sp.deviceToken ?? "";

  const deepLink = issuedKey
    ? `nivash://activate?key=${encodeURIComponent(issuedKey)}${
        deviceToken ? `&deviceToken=${encodeURIComponent(deviceToken)}` : ""
      }`
    : "";

  return (
    <>
      <h1>Payment Received</h1>
      <div className="card">
        {orderId ? (
          <p>
            <strong>Order ID:</strong> <code>{orderId}</code>
          </p>
        ) : null}

        {issuedKey ? (
          <>
            <p>
              <strong>Your Access Key:</strong>
            </p>
            <p>
              <code>{issuedKey}</code>
            </p>
            <p className="muted">
              A copy has also been sent to your account email. This key binds to the first device
              that activates it.
            </p>
            <div className="row-actions">
              <a href={deepLink} className="btn">
                Open App &amp; Activate
              </a>
              <Link href="/account" className="btn btn-secondary">
                View Account
              </Link>
            </div>
          </>
        ) : (
          <p>
            Your payment is being confirmed via webhook. Check your email or{" "}
            <Link href="/account">Account page</Link> in a few seconds.
          </p>
        )}
      </div>
    </>
  );
}
