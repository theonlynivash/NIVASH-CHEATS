import { createHmac } from "node:crypto";

/**
 * Computes the stable server-side device_hash = HMAC-SHA256(pepper, clientDeviceId).
 * The client computes deviceId = SHA-256(ssaid|manufacturer|model|device) and never sees the pepper.
 */
export function deriveDeviceHash(clientDeviceId: string): string {
  const pepper = process.env.DEVICE_PEPPER;
  if (!pepper || pepper.length < 16) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("DEVICE_PEPPER is not configured");
    }
    return createHmac("sha256", "nivash-dev-device-pepper-only")
      .update(clientDeviceId.toLowerCase(), "utf8")
      .digest("hex");
  }
  return createHmac("sha256", pepper)
    .update(clientDeviceId.toLowerCase(), "utf8")
    .digest("hex");
}
