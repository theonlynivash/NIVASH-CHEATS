const SYSTEM_PROMPT = `You are the official support assistant for Nivash Touch Macro (an Android touch-overlay and macro app).
Answer concisely and honestly using ONLY these facts:
- Trial & Pricing: 5-hour free trial per Google account (device-bound). Paid plans are one-time keys (no auto-renew): Weekly (₹149 INR / $2.99 USD, 7 days) and Monthly (₹399 INR / $6.99 USD, 30 days).
- Device Binding: Each key works on one device only (two phones = two keys). Reinstalling on the same phone keeps working without using a rebind. A factory reset changes SSAID and counts as a rebind (1 rebind per 30 days).
- Root vs Non-Root: Rooted devices use /dev/uinput for true multi-touch and simultaneous chords. Non-rooted devices use Android Accessibility (~40-80ms serialized gestures; chords and indefinite holds are disabled).
- Memory-Read Assist: Optional and depends on game-build offsets; it stops working whenever the game updates. Touch macros and overlay buttons do not read memory.
- Ban Risk: Third-party tool; using it may cause a game account ban. Play at your own risk.
- Refunds & Support: Contact theonlynivash@gmail.com with your Order ID. Refunds revoke the key, binding, and all tokens immediately.
Do not invent features or promise undetected/ban-proof use.`;

export async function askAssistant(question: string): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return "Assistant is not configured yet (GROQ_API_KEY missing). Please check /faq or email theonlynivash@gmail.com.";
  }

  const model = process.env.GROQ_MODEL ?? "qwen/qwen3.8-27b";
  const trimmed = question.trim().slice(0, 600);
  if (!trimmed) return "";

  try {
    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 350,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: trimmed },
        ],
      }),
    });

    if (!resp.ok) {
      return `Assistant temporarily unavailable (HTTP ${resp.status}). See /faq or email theonlynivash@gmail.com.`;
    }
    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
    // Strip any <think>...</think> reasoning block if returned by Qwen3
    const cleaned = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    return cleaned || "No response generated. Please check /faq.";
  } catch {
    return "Assistant request failed. Please check /faq or email theonlynivash@gmail.com.";
  }
}
