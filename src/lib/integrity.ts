export interface IntegrityResult {
  ok: boolean;
  reason?: string;
}

export async function verifyPlayIntegrity(
  integrityToken: string,
  expectedDeviceHash: string
): Promise<IntegrityResult> {
  const trimmed = integrityToken.trim();
  if (trimmed.length < 32) {
    return { ok: false, reason: "integrityToken too short" };
  }

  if (process.env.PLAY_INTEGRITY_STRICT !== "true") {
    return { ok: true };
  }

  const pkg = process.env.PLAY_PACKAGE_NAME;
  const accessToken = process.env.GOOGLE_PLAY_ACCESS_TOKEN;
  if (!pkg || !accessToken) {
    return { ok: false, reason: "Play Integrity credentials not configured on server" };
  }

  try {
    const resp = await fetch(
      `https://playintegrity.googleapis.com/v1/${encodeURIComponent(pkg)}:decodeIntegrityToken`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ integrity_token: trimmed }),
      }
    );
    if (!resp.ok) {
      return { ok: false, reason: `Play Integrity HTTP ${resp.status}` };
    }
    const data = (await resp.json()) as {
      tokenPayloadExternal?: {
        requestDetails?: { nonce?: string; requestPackageName?: string };
        deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
      };
    };
    const payload = data.tokenPayloadExternal;
    if (!payload) return { ok: false, reason: "Missing tokenPayloadExternal" };
    if (payload.requestDetails?.requestPackageName !== pkg) {
      return { ok: false, reason: "Package name mismatch" };
    }
    if (payload.requestDetails?.nonce && payload.requestDetails.nonce !== expectedDeviceHash) {
      return { ok: false, reason: "Integrity nonce mismatch" };
    }
    const verdicts = payload.deviceIntegrity?.deviceRecognitionVerdict ?? [];
    if (!verdicts.includes("MEETS_DEVICE_INTEGRITY") && !verdicts.includes("MEETS_BASIC_INTEGRITY")) {
      return { ok: false, reason: "Device failed Play Integrity verdict" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "Play Integrity request failed" };
  }
}
