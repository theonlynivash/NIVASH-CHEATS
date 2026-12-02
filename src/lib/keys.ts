import { createHash, randomBytes } from "node:crypto";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Generates a 130-bit (>= 128-bit) CSPRNG key in Crockford Base32,
 * formatted in readable 4-character groups: XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX
 */
export function generateLicenseKey(): string {
  const bytes = randomBytes(17);
  let bits = 0;
  let value = 0;
  let raw = "";

  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      raw += CROCKFORD[(value >>> (bits - 5)) & 31] ?? "0";
      bits -= 5;
      if (raw.length === 26) break;
    }
    if (raw.length === 26) break;
  }

  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    groups.push(raw.slice(i, i + 4));
  }
  return groups.join("-");
}

export function normalizeKey(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

export function hashKey(rawOrNormalizedKey: string): string {
  const norm = normalizeKey(rawOrNormalizedKey);
  return createHash("sha256").update(norm, "utf8").digest("hex");
}

export function keyPrefix(rawOrNormalizedKey: string): string {
  const norm = normalizeKey(rawOrNormalizedKey);
  return `${norm.slice(0, 4)}…${norm.slice(-4)}`;
}
