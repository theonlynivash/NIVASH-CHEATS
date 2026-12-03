import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { SESSION_COOKIE_NAME, sha256Hex } from "@/lib/authGuard";
import { DEVELOPER_EMAIL } from "@/lib/config";
import { getPool } from "@/lib/db";

const ReleaseSchema = z.object({
  versionCode: z.coerce.number().int().positive(),
  versionName: z.string().trim().min(1).max(32),
  downloadUrl: z.string().trim().url(),
  releaseNotes: z.string().trim().max(1000).optional(),
  forceUpdate: z.boolean().optional(),
});

async function isDeveloperSession(req: NextRequest): Promise<string | null> {
  const secret = process.env.ADMIN_API_SECRET;
  const bearer = req.headers.get("authorization");
  if (secret && bearer?.startsWith("Bearer ")) {
    const tok = bearer.slice(7).trim();
    const a = Buffer.from(tok, "utf8");
    const b = Buffer.from(secret, "utf8");
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return DEVELOPER_EMAIL;
    }
  }

  const rawSession = req.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();
  if (!rawSession) return null;

  const res = await getPool().query<{ email: string }>(
    `SELECT a.email
     FROM device_sessions ds
     JOIN accounts a ON a.id = ds.account_id
     WHERE ds.session_hash = $1 AND ds.revoked_at IS NULL AND ds.expires_at > NOW()`,
    [sha256Hex(rawSession)]
  );
  const email = res.rows[0]?.email?.toLowerCase();
  return email === DEVELOPER_EMAIL ? email : null;
}

export async function GET(): Promise<NextResponse> {
  try {
    const res = await getPool().query<{
      version_code: number;
      version_name: string;
      download_url: string;
      release_notes: string;
      force_update: boolean;
      created_at: Date;
    }>(
      `SELECT version_code, version_name, download_url, release_notes, force_update, created_at
       FROM app_releases
       ORDER BY version_code DESC, created_at DESC
       LIMIT 1`
    );
    const row = res.rows[0];
    if (!row) {
      return NextResponse.json(
        {
          versionCode: 1,
          versionName: "2.0",
          downloadUrl: "",
          releaseNotes: "",
          forceUpdate: false,
        },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      {
        versionCode: row.version_code,
        versionName: row.version_name,
        downloadUrl: row.download_url,
        releaseNotes: row.release_notes,
        forceUpdate: row.force_update,
        publishedAt: row.created_at.toISOString(),
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { versionCode: 1, versionName: "2.0", downloadUrl: "", releaseNotes: "", forceUpdate: false },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const publisher = await isDeveloperSession(req);
  if (!publisher) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  let input: Record<string, unknown>;
  const ct = req.headers.get("content-type") ?? "";
  const isForm = !ct.includes("application/json");

  if (isForm) {
    const fd = await req.formData();
    input = {
      versionCode: fd.get("versionCode"),
      versionName: fd.get("versionName"),
      downloadUrl: fd.get("downloadUrl"),
      releaseNotes: fd.get("releaseNotes") ?? "",
      forceUpdate: fd.get("forceUpdate") === "on",
    };
  } else {
    input = (await req.json()) as Record<string, unknown>;
  }

  const parsed = ReleaseSchema.safeParse(input);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid release input" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  await getPool().query(
    `INSERT INTO app_releases (version_code, version_name, download_url, release_notes, force_update, published_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [d.versionCode, d.versionName, d.downloadUrl, d.releaseNotes ?? "", Boolean(d.forceUpdate), publisher]
  );

  await getPool().query(
    `INSERT INTO audit_logs (event_type, meta_json)
     VALUES ('APP_RELEASE_PUBLISHED', $1::jsonb)`,
    [JSON.stringify({ versionCode: d.versionCode, versionName: d.versionName })]
  );

  if (isForm) {
    return NextResponse.redirect(new URL("/dev?tab=releases", req.url), 303);
  }
  return NextResponse.json({ ok: true, versionCode: d.versionCode, versionName: d.versionName }, { status: 201 });
}
