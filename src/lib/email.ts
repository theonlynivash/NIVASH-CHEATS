import nodemailer from "nodemailer";

/**
 * Transactional email delivery via Gmail SMTP (nodemailer) or Resend.
 * Logs orderId only; never logs full license keys.
 */
export async function sendKeyEmail(params: {
  to: string;
  orderId: string;
  planLabel: string;
  licenseKey: string;
}): Promise<boolean> {
  const subject = `Your ${params.planLabel} Access Key (Order ${params.orderId.slice(0, 8)})`;
  const text = [
    "Thank you for your purchase.",
    `Order ID: ${params.orderId}`,
    `Plan: ${params.planLabel}`,
    `Access Key: ${params.licenseKey}`,
    "",
    "Open the app and tap Activate, or open:",
    `nivash://activate?key=${encodeURIComponent(params.licenseKey)}`,
  ].join("\n");

  const smtpHost = process.env.SMTP_HOST;
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASSWORD;
  const emailFrom = process.env.EMAIL_FROM ?? emailUser;

  if (smtpHost && emailUser && emailPass && emailFrom) {
    try {
      const port = Number(process.env.SMTP_PORT ?? "465");
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure: port === 465,
        auth: { user: emailUser, pass: emailPass },
      });
      await transporter.sendMail({
        from: emailFrom,
        to: params.to,
        subject,
        text,
      });
      console.info(JSON.stringify({ event: "SMTP_EMAIL_SENT", orderId: params.orderId }));
      return true;
    } catch {
      console.error(JSON.stringify({ event: "SMTP_EMAIL_ERROR", orderId: params.orderId }));
      return false;
    }
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL ?? "keys@nivash-keys.example";
  if (!apiKey) {
    console.warn(JSON.stringify({ event: "EMAIL_SKIPPED_NO_PROVIDER", orderId: params.orderId }));
    return false;
  }

  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [params.to], subject, text }),
    });
    console.info(
      JSON.stringify({
        event: resp.ok ? "RESEND_EMAIL_SENT" : "RESEND_EMAIL_FAILED",
        orderId: params.orderId,
        status: resp.status,
      })
    );
    return resp.ok;
  } catch {
    console.error(JSON.stringify({ event: "RESEND_EMAIL_ERROR", orderId: params.orderId }));
    return false;
  }
}
