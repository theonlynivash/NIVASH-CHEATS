import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getPool } from "./db";
import type { PlanId } from "./config";

export const SESSION_COOKIE_NAME = "nivash_session";
export const DEVICE_TOKEN_HEADER = "x-device-token";

export type AuthErrorCode =
  | "SESSION_MISSING"
  | "SESSION_INVALID"
  | "DEVICE_MISMATCH"
  | "ACCOUNT_MISMATCH"
  | "KEY_NOT_FOUND"
  | "KEY_REVOKED"
  | "PLAN_EXPIRED"
  | "BINDING_MISMATCH";

export interface AuthenticatedContext {
  sessionId: string;
  accountId: string;
  email: string;
  deviceId: string;
  deviceHash: string;
  deviceLabel: string;
}

export interface FourWayVerifiedKey {
  keyId: string;
  plan: PlanId;
  status: string;
  expiresAt: Date;
  boundDeviceHash: string;
}

export function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

export function authError(code: AuthErrorCode, message: string, httpStatus: number): NextResponse {
  return NextResponse.json({ error: code, message }, { status: httpStatus });
}

/**
 * Validates:
 *   1) Session valid (cookie OR Bearer token) + optional scoped X-Device-Token
 *   2) deviceHash matches the session's bound device
 */
export async function requireSessionAndDevice(
  req: NextRequest,
  expectedDeviceHash?: string
): Promise<{ ok: true; ctx: AuthenticatedContext } | { ok: false; res: NextResponse }> {
  const bearer = req.headers.get("authorization");
  const rawSession = bearer?.startsWith("Bearer ")
    ? bearer.slice(7).trim()
    : req.cookies.get(SESSION_COOKIE_NAME)?.value?.trim();

  if (!rawSession) {
    return { ok: false, res: authError("SESSION_MISSING", "Authentication required", 401) };
  }

  const deviceToken = req.headers.get(DEVICE_TOKEN_HEADER)?.trim();
  const sessionHash = sha256Hex(rawSession);

  const query = deviceToken
    ? `SELECT ds.id AS session_id, ds.account_id, a.email, d.id AS device_id, d.device_hash, d.device_label
       FROM device_sessions ds
       JOIN accounts a ON a.id = ds.account_id
       JOIN devices d ON d.id = ds.device_id
       WHERE ds.session_hash = $1
         AND ds.device_token_hash = $2
         AND ds.revoked_at IS NULL
         AND ds.expires_at > NOW()`
    : `SELECT ds.id AS session_id, ds.account_id, a.email, d.id AS device_id, d.device_hash, d.device_label
       FROM device_sessions ds
       JOIN accounts a ON a.id = ds.account_id
       JOIN devices d ON d.id = ds.device_id
       WHERE ds.session_hash = $1
         AND ds.revoked_at IS NULL
         AND ds.expires_at > NOW()`;

  const params = deviceToken ? [sessionHash, sha256Hex(deviceToken)] : [sessionHash];
  const res = await getPool().query<{
    session_id: string;
    account_id: string;
    email: string;
    device_id: string;
    device_hash: string;
    device_label: string;
  }>(query, params);

  const row = res.rows[0];
  if (!row) {
    return { ok: false, res: authError("SESSION_INVALID", "Session expired or revoked", 401) };
  }

  if (expectedDeviceHash && expectedDeviceHash !== row.device_hash) {
    return {
      ok: false,
      res: authError("DEVICE_MISMATCH", "deviceHash does not match active device session", 403),
    };
  }

  return {
    ok: true,
    ctx: {
      sessionId: row.session_id,
      accountId: row.account_id,
      email: row.email,
      deviceId: row.device_id,
      deviceHash: row.device_hash,
      deviceLabel: row.device_label,
    },
  };
}

/**
 * Performs the remaining checks of the four-way validation for an existing key:
 *   3) Account matches the key's owner
 *   4) Binding matches the session's deviceHash AND plan is active & not expired
 */
export async function verifyKeyFourWay(
  keyId: string,
  ctx: AuthenticatedContext
): Promise<{ ok: true; key: FourWayVerifiedKey } | { ok: false; res: NextResponse }> {
  const res = await getPool().query<{
    id: string;
    owner_account_id: string;
    plan: PlanId;
    status: string;
    expires_at: Date | null;
    bound_device_hash: string | null;
    binding_active: boolean | null;
  }>(
    `SELECT k.id, k.owner_account_id, k.plan, k.status, k.expires_at,
            b.device_hash AS bound_device_hash, b.active AS binding_active
     FROM keys k
     LEFT JOIN bindings b ON b.key_id = k.id
     WHERE k.id = $1`,
    [keyId]
  );

  const row = res.rows[0];
  if (!row) {
    return { ok: false, res: authError("KEY_NOT_FOUND", "Key does not exist", 404) };
  }
  if (row.owner_account_id !== ctx.accountId) {
    return { ok: false, res: authError("ACCOUNT_MISMATCH", "Key belongs to another account", 403) };
  }
  if (row.status === "revoked") {
    return { ok: false, res: authError("KEY_REVOKED", "Key was revoked", 403) };
  }
  if (!row.binding_active || row.bound_device_hash !== ctx.deviceHash) {
    return { ok: false, res: authError("BINDING_MISMATCH", "Key is bound to another device", 409) };
  }
  if (row.status !== "active" || !row.expires_at || row.expires_at.getTime() <= Date.now()) {
    return { ok: false, res: authError("PLAN_EXPIRED", "Plan has expired", 403) };
  }

  return {
    ok: true,
    key: {
      keyId: row.id,
      plan: row.plan,
      status: row.status,
      expiresAt: row.expires_at,
      boundDeviceHash: row.bound_device_hash,
    },
  };
}
