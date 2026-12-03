import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { askAssistant } from "@/lib/assistant";
import { checkRateLimit, extractClientIp, hashIp } from "@/lib/rateLimit";

const AskSchema = z.object({
  question: z.string().trim().min(2).max(600),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ipHash = hashIp(extractClientIp(req));
  try {
    const ok = await checkRateLimit(`assistant:ip:${ipHash}`, 12, 60);
    if (!ok) {
      return NextResponse.json({ error: "RATE_LIMITED", message: "Too many questions" }, { status: 429 });
    }
  } catch {
    // Allow assistant if DB rate-limit table is temporarily unreachable
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "BAD_JSON" }, { status: 400 });
  }

  const parsed = AskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "VALIDATION_ERROR" }, { status: 400 });
  }

  const answer = await askAssistant(parsed.data.question);
  return NextResponse.json({ answer }, { status: 200, headers: { "Cache-Control": "no-store" } });
}
