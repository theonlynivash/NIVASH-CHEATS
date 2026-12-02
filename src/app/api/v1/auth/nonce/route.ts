import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { deriveDeviceHash } from "@/lib/device";
import { issueAuthNonce } from "@/lib/googleAuth";

const NonceQuerySchema = z.object({
  deviceId: z.string().regex(/^[a-f0-9]{64}$/i, "deviceId must be 64 hex chars"),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  const deviceId = req.nextUrl.searchParams.get("deviceId") ?? "";
  const parsed = NonceQuerySchema.safeParse({ deviceId });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid deviceId" },
      { status: 400 }
    );
  }

  const deviceHash = deriveDeviceHash(parsed.data.deviceId);
  const data = await issueAuthNonce(deviceHash);
  return NextResponse.json(data, { status: 200, headers: { "Cache-Control": "no-store" } });
}
