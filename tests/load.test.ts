import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { sha256Hex } from "../src/lib/authGuard.ts";
import { getPool, withTransaction } from "../src/lib/db.ts";
import { deriveDeviceHash } from "../src/lib/device.ts";
import { generateLicenseKey, hashKey, keyPrefix } from "../src/lib/keys.ts";
import { POST as activatePost } from "../src/app/api/v1/activate/route.ts";
import { POST as refreshPost } from "../src/app/api/v1/refresh/route.ts";

const HAS_DB = Boolean(process.env.DATABASE_URL);

test(
  "M5 load sanity check: 20 concurrent activations + rate-limit enforcement on Neon Postgres",
  { skip: !HAS_DB ? "DATABASE_URL not set" : false },
  async () => {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    process.env.ED25519_PRIVATE_KEY_PEM = privateKey;
    process.env.ED25519_PUBLIC_KEY_PEM = publicKey;

    const pool = getPool();
    try {
      const deviceId = "c".repeat(64);
      const deviceHash = deriveDeviceHash(deviceId);
      const rawKey = generateLicenseKey();
      const sess = randomBytes(24).toString("base64url");
      const devTok = randomBytes(24).toString("base64url");

      await withTransaction(async (client) => {
        const acc = await client.query<{ id: string }>(
          `INSERT INTO accounts (google_sub, email, display_name)
           VALUES ($1, 'load@example.com', 'LoadTester') RETURNING id`,
          [`load_sub_${Date.now()}`]
        );
        const accountId = acc.rows[0]!.id;
        const dev = await client.query<{ id: string }>(
          `INSERT INTO devices (account_id, device_hash, device_label)
           VALUES ($1, $2, 'LoadPhone') RETURNING id`,
          [accountId, deviceHash]
        );
        await client.query(
          `INSERT INTO device_sessions (account_id, device_id, install_id_hash, session_hash, device_token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '1 day')`,
          [accountId, dev.rows[0]!.id, sha256Hex("load_install"), sha256Hex(sess), sha256Hex(devTok)]
        );
        await client.query(
          `INSERT INTO keys (owner_account_id, key_hash, key_prefix, plan, status)
           VALUES ($1, $2, $3, 'weekly', 'unused')`,
          [accountId, hashKey(rawKey), keyPrefix(rawKey)]
        );
      });

      const reqs = Array.from({ length: 20 }, (_, i) =>
        activatePost(
          new NextRequest("http://localhost/api/v1/activate", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-forwarded-for": `10.0.0.${i + 10}`,
              authorization: `Bearer ${sess}`,
              "x-device-token": devTok,
            },
            body: JSON.stringify({ key: rawKey, deviceId, integrityToken: "load-test-integrity-token-123456" }),
          })
        )
      );

      const responses = await Promise.all(reqs);
      const okCount = responses.filter((r) => r.status === 200).length;
      const rateLimitedCount = responses.filter((r) => r.status === 429).length;
      assert.ok(okCount >= 1 && okCount <= 15, `Expected 1..15 successes, got ${okCount}`);
      assert.equal(okCount + rateLimitedCount, 20);

      const firstOk = responses.find((r) => r.status === 200)!;
      const { token } = (await firstOk.json()) as { token: string };
      const refRes = await refreshPost(
        new NextRequest("http://localhost/api/v1/refresh", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "10.0.0.99",
            authorization: `Bearer ${sess}`,
            "x-device-token": devTok,
          },
          body: JSON.stringify({ token, deviceId }),
        })
      );
      assert.equal(refRes.status, 200);
    } finally {
      await pool.end();
    }
  }
);
