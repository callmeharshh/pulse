import type { CompleteOptions, CompleteResult, LLMProvider } from "../types.js";

// The mock provider lets you watch the whole loop run with NO API key and NO spend.
// "Make it run, then make it real." It returns shaped-but-fake output so discovery,
// triage, maker and checker all exercise their real code paths.
export class MockProvider implements LLMProvider {
  name = "mock";

  async complete(prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
    let text: string;

    if (/return only json/i.test(prompt) && /verdict|rubric|grade/i.test(prompt)) {
      // Pretend to be the checker: pass with a decent score.
      text = JSON.stringify({
        score: 8,
        pass: true,
        reasons: ["[mock] reads as authentic and specific", "[mock] no fabricated claims"],
        fixes: [],
      });
    } else if (/return only json/i.test(prompt) && /score|triage|rank/i.test(prompt)) {
      // Pretend to be triage: emit a plausible score.
      text = JSON.stringify({ score: 7.5, reasoning: "[mock] strong fit, deadline is comfortable" });
    } else {
      // Pretend to be the maker: a short, voice-y draft.
      text =
        "[mock draft] Hey — saw this and it's a strong fit for what I'm building. " +
        "Here's a tight pitch tied to my recent work, with a concrete next step. " +
        "(Set ANTHROPIC_API_KEY to get real drafts.)";
    }

    // Rough token estimate so the budget plumbing has realistic-ish numbers (cost stays $0).
    const inputTokens = Math.ceil(prompt.length / 4);
    const outputTokens = Math.ceil(text.length / 4);
    return { text, model: opts.model, usage: { inputTokens, outputTokens, costUsd: 0 } };
  }
}
