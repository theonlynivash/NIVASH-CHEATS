import { NextRequest, NextResponse } from "next/server";
import { ADMIN_COOKIE_NAME, signAdminToken, verifyAdminToken } from "@/lib/adminAuth";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const token = req.nextUrl.searchParams.get("token") ?? undefined;
  if (!verifyAdminToken(token)) {
    return NextResponse.json({ error: "INVALID_OR_EXPIRED_MAGIC_LINK" }, { status: 401 });
  }

  const sessionToken = signAdminToken(12 * 3600);
  const res = NextResponse.redirect(new URL("/admin", req.url), 303);
  res.cookies.set(ADMIN_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 3600,
  });
  return res;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const operatorEmail = process.env.ADMIN_OPERATOR_EMAIL;
  const resendKey = process.env.RESEND_API_KEY;
  if (!operatorEmail) {
    return NextResponse.json({ error: "ADMIN_OPERATOR_EMAIL not configured" }, { status: 500 });
  }

  const magicToken = signAdminToken(10 * 60);
  const link = `${req.nextUrl.origin}/api/admin/magic-link?token=${encodeURIComponent(magicToken)}`;

  if (resendKey) {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL ?? "admin@nivash-keys.example",
        to: [operatorEmail],
        subject: "Nivash Admin Magic Link (10 min)",
        text: `Sign in to Admin:\n${link}\n`,
      }),
    });
  }

  return NextResponse.json(
    { ok: true, message: "If configured, a magic link was sent to the operator email." },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
