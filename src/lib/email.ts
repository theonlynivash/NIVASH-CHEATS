/**
 * Transactional email delivery via Resend.
 * Logs orderId only; never logs full license keys.
 */
export async function sendKeyEmail(params: {
  to: string;
  orderId: string;
  planLabel: string;
  licenseKey: string;
}): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL ?? "keys@nivash-keys.example";
  if (!apiKey) {
    console.warn(JSON.stringify({ event: "EMAIL_SKIPPED_NO_KEY", orderId: params.orderId }));
    return false;
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: `Your ${params.planLabel} Access Key (Order ${params.orderId.slice(0, 8)})`,
        text: [
          `Thank you for your purchase.`,
          `Order ID: ${params.orderId}`,
          `Plan: ${params.planLabel}`,
          `Access Key: ${params.licenseKey}`,
          ``,
          `Open the app and tap Activate, or open:`,
          `nivash://activate?key=${encodeURIComponent(params.licenseKey)}`,
        ].join("\n"),
      }),
    });

    console.info(
      JSON.stringify({
        event: resp.ok ? "EMAIL_SENT" : "EMAIL_FAILED",
        orderId: params.orderId,
        status: resp.status,
      })
    );
    return resp.ok;
  } catch {
    console.error(JSON.stringify({ event: "EMAIL_ERROR", orderId: params.orderId }));
    return false;
  }
}
