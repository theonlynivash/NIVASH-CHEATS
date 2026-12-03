import { askAssistant } from "@/lib/assistant";

export const dynamic = "force-dynamic";

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const sp = await searchParams;
  const question = sp.q?.trim() ?? "";
  const answer = question ? await askAssistant(question) : "";

  return (
    <>
      <div className="step-pill">AI Support Assistant</div>
      <h1>Ask about Setup, Keys &amp; Pricing</h1>
      <p className="muted">
        Ask any question about root vs non-root, device binding, 5-hour trials, or refunds.
      </p>

      <form method="GET" action="/assistant" className="card">
        <label htmlFor="q">Your question</label>
        <input
          id="q"
          name="q"
          type="text"
          defaultValue={question}
          placeholder="e.g. Does it work without root? What happens if I reinstall?"
          required
        />
        <button type="submit" className="btn">
          Ask Assistant
        </button>
      </form>

      {answer ? (
        <div className="card">
          <h2>Answer</h2>
          <p>{answer}</p>
        </div>
      ) : null}
    </>
  );
}
