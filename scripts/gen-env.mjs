import { createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const der = createPublicKey(publicKey).export({ type: "spki", format: "der" });
// Ed25519 SPKI DER is 44 bytes: 12-byte ASN.1 header + 32-byte raw public key
const raw32 = der.subarray(der.length - 32);
const javaBytes = Array.from(raw32)
  .map((b) => `(byte) 0x${b.toString(16).padStart(2, "0")}`)
  .join(", ");

console.log("=== VERCEL ENV VARS ===");
console.log(`ED25519_PRIVATE_KEY_PEM="${privateKey.replace(/\n/g, "\\n")}"`);
console.log(`ED25519_PUBLIC_KEY_PEM="${publicKey.replace(/\n/g, "\\n")}"`);
console.log(`DEVICE_PEPPER="${randomBytes(32).toString("hex")}"`);
console.log(`IP_HASH_SALT="${randomBytes(32).toString("hex")}"`);
console.log(`ADMIN_API_SECRET="${randomBytes(24).toString("hex")}"`);
console.log(`CRON_SECRET="${randomBytes(24).toString("hex")}"`);
console.log("\n=== ANDROID TokenV2Verifier.java DEFAULT_RAW_PUBKEY ===");
console.log(`private static final byte[] DEFAULT_RAW_PUBKEY = new byte[] { ${javaBytes} };`);
