import { NextRequest, NextResponse } from "next/server";
import { requireSessionAndDevice } from "@/lib/authGuard";
import { getPool } from "@/lib/db";

const TERMS_COOKIE_NAME = "nivash_terms_accepted";

export async function POST(req: NextRequest): Promise<NextResponse> {
  const auth = await requireSessionAndDevice(req);
  if (!auth.ok) {
    return NextResponse.redirect(new URL("/", req.url), 303);
  }

  const fd = await req.formData();
  const c1 = fd.get("accept_ban") === "on";
  const c2 = fd.get("accept_guarantee") === "on";
  const c3 = fd.get("accept_terms") === "on";

  if (!c1 || !c2 || !c3) {
    return NextResponse.redirect(new URL("/?termsError=1", req.url), 303);
  }

  await getPool().query(
    `INSERT INTO audit_logs (event_type, account_id, device_hash)
     VALUES ('TERMS_ACCEPTED', $1, $2)`,
    [auth.ctx.accountId, auth.ctx.deviceHash]
  );

  const res = NextResponse.redirect(new URL("/", req.url), 303);
  res.cookies.set(TERMS_COOKIE_NAME, "1", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" && req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 365 * 24 * 3600,
  });
  return res;
}
