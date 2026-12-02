import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { PLANS } from "../src/lib/config.ts";
import { getPool, withTransaction } from "../src/lib/db.ts";
import { deriveDeviceHash } from "../src/lib/device.ts";
import { generateLicenseKey, hashKey, keyPrefix, normalizeKey } from "../src/lib/keys.ts";
import { signTokenV2, verifyTokenV2 } from "../src/lib/tokens.ts";

const HAS_DB = Boolean(process.env.DATABASE_URL);

test("CSPRNG license keys are >= 128 bits and normalize consistently", () => {
  const k = generateLicenseKey();
  const norm = normalizeKey(k);
  assert.equal(norm.length, 26);
  assert.equal(hashKey(k), hashKey(k.toLowerCase().replace(/-/g, " ")));
});

test("Token v2 signs and verifies Ed25519 payload with feature flags", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  const now = Math.floor(Date.now() / 1000);
  const token = signTokenV2(
    {
      a: "acc-123",
      k: "key-456",
      d: "a".repeat(64),
      p: "weekly",
      f: [...PLANS.weekly.features],
      iat: now,
      exp: now + PLANS.weekly.durationSec,
      g: PLANS.weekly.graceSec,
    },
    privateKey
  );

  assert.ok(token.startsWith("v2."));
  const verified = verifyTokenV2(token, publicKey);
  assert.ok(verified !== null);
  assert.equal(verified.a, "acc-123");
  assert.equal(verified.p, "weekly");
  assert.deepEqual(verified.f, [...PLANS.weekly.features]);

  const parts = token.split(".");
  const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
  assert.equal(verifyTokenV2(tampered, publicKey), null);
});

test(
  "M1 Postgres acceptance suite (binding, reinstall, mismatch, logout, revoke)",
  { skip: !HAS_DB ? "DATABASE_URL not set; run against real Postgres" : false },
  async () => {
    const { sha256Hex } = await import("../src/lib/authGuard.ts");
    const { POST: activatePost } = await import("../src/app/api/v1/activate/route.ts");
    const { POST: refreshPost } = await import("../src/app/api/v1/refresh/route.ts");
    const { POST: logoutPost } = await import("../src/app/api/v1/auth/logout/route.ts");
    const { POST: revokePost } = await import("../src/app/api/admin/keys/revoke/route.ts");

    const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    process.env.ED25519_PRIVATE_KEY_PEM = privateKey;
    process.env.ED25519_PUBLIC_KEY_PEM = publicKey;
    process.env.ADMIN_API_SECRET = "test-admin-secret-123456";

    const pool = getPool();
    try {
    const migrationSql = readFileSync(new URL("../migrations/001_init.sql", import.meta.url), "utf8");
    await pool.query(migrationSql);

    const deviceIdA = "a".repeat(64);
    const deviceIdB = "b".repeat(64);
    const deviceHashA = deriveDeviceHash(deviceIdA);
    const deviceHashB = deriveDeviceHash(deviceIdB);
    const rawKey = generateLicenseKey();

    const sessA1 = randomBytes(24).toString("base64url");
    const devTokA1 = randomBytes(24).toString("base64url");
    const sessA2 = randomBytes(24).toString("base64url");
    const devTokA2 = randomBytes(24).toString("base64url");
    const sessB = randomBytes(24).toString("base64url");
    const devTokB = randomBytes(24).toString("base64url");

    const { keyId } = await withTransaction(async (client) => {
      const acc = await client.query<{ id: string }>(
        `INSERT INTO accounts (google_sub, email, display_name)
         VALUES ($1, 'test@example.com', 'Tester')
         RETURNING id`,
        [`sub_${Date.now()}`]
      );
      const accountId = acc.rows[0]!.id;

      const devA = await client.query<{ id: string }>(
        `INSERT INTO devices (account_id, device_hash, device_label)
         VALUES ($1, $2, 'Pixel 7') RETURNING id`,
        [accountId, deviceHashA]
      );
      const devB = await client.query<{ id: string }>(
        `INSERT INTO devices (account_id, device_hash, device_label)
         VALUES ($1, $2, 'Realme GT') RETURNING id`,
        [accountId, deviceHashB]
      );

      for (const [devId, s, dt] of [
        [devA.rows[0]!.id, sessA1, devTokA1],
        [devA.rows[0]!.id, sessA2, devTokA2],
        [devB.rows[0]!.id, sessB, devTokB],
      ] as const) {
        await client.query(
          `INSERT INTO device_sessions (account_id, device_id, install_id_hash, session_hash, device_token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '1 day')`,
          [accountId, devId, sha256Hex("install"), sha256Hex(s), sha256Hex(dt)]
        );
      }

      const kRes = await client.query<{ id: string }>(
        `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, status)
         VALUES ($1, $2, $3, 'weekly', 'unused') RETURNING id`,
        [accountId, hashKey(rawKey), keyPrefix(rawKey)]
      );
      return { keyId: kRes.rows[0]!.id };
    });

    // 1. Activate on Phone A
    const actA = await activatePost(
      new NextRequest("http://localhost/api/v1/activate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessA1}`,
          "x-device-token": devTokA1,
        },
        body: JSON.stringify({ key: rawKey, deviceId: deviceIdA, integrityToken: "test-integrity-token-placeholder" }),
      })
    );
    assert.equal(actA.status, 200);
    const actABody = (await actA.json()) as { token: string };

    // 2. Same key on Phone B -> 409 with rebind offer
    const actB = await activatePost(
      new NextRequest("http://localhost/api/v1/activate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessB}`,
          "x-device-token": devTokB,
        },
        body: JSON.stringify({ key: rawKey, deviceId: deviceIdB, integrityToken: "test-integrity-token-placeholder" }),
      })
    );
    assert.equal(actB.status, 409);
    const actBBody = (await actB.json()) as { error: string; rebindEligible: boolean };
    assert.equal(actBBody.error, "DEVICE_MISMATCH");

    // 3. Same key + same device (reinstall session A2) -> reissues without consuming rebind
    const actA2 = await activatePost(
      new NextRequest("http://localhost/api/v1/activate", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessA2}`,
          "x-device-token": devTokA2,
        },
        body: JSON.stringify({ key: rawKey, deviceId: deviceIdA, integrityToken: "test-integrity-token-placeholder" }),
      })
    );
    assert.equal(actA2.status, 200);

    // 4. Refresh with mismatched deviceId -> 403 refused
    const badRefresh = await refreshPost(
      new NextRequest("http://localhost/api/v1/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessA2}`,
          "x-device-token": devTokA2,
        },
        body: JSON.stringify({ token: actABody.token, deviceId: deviceIdB }),
      })
    );
    assert.equal(badRefresh.status, 403);

    // 5. Logout on session A1 leaves session A2 and B active
    const out1 = await logoutPost(
      new NextRequest("http://localhost/api/v1/auth/logout", {
        method: "POST",
        headers: { authorization: `Bearer ${sessA1}`, "x-device-token": devTokA1 },
      })
    );
    assert.equal(out1.status, 200);

    const okRefresh = await refreshPost(
      new NextRequest("http://localhost/api/v1/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessA2}`,
          "x-device-token": devTokA2,
        },
        body: JSON.stringify({ token: actABody.token }),
      })
    );
    assert.equal(okRefresh.status, 200);
    assert.equal(okRefresh.headers.get("cache-control"), "no-store");
    const rotatedTok = okRefresh.headers.get("x-device-token")!;
    assert.ok(rotatedTok);

    // 6. Admin revoke revokes key within one refresh
    const rev = await revokePost(
      new NextRequest("http://localhost/api/admin/keys/revoke", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.ADMIN_API_SECRET}`,
        },
        body: JSON.stringify({ keyId, reason: "refund_test" }),
      })
    );
    assert.equal(rev.status, 200);

    const afterRevoke = await refreshPost(
      new NextRequest("http://localhost/api/v1/refresh", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${sessA2}`,
          "x-device-token": rotatedTok,
        },
        body: JSON.stringify({ token: actABody.token }),
      })
    );
    assert.equal(afterRevoke.status, 403);
    } finally {
      await pool.end();
    }
  }
);
