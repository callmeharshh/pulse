import type { Draft, LLMProvider, LoopConfig, ScoredFinding, Verdict } from "../types.js";
import { config } from "../config.js";

// The MAKER. It writes the draft. It does NOT judge whether the draft is good — that's the
// checker's job, on purpose. A separate critic is the only reason "done" can be trusted.
export async function makeDraft(
  llm: LLMProvider,
  loop: LoopConfig,
  finding: ScoredFinding,
  profileText: string,
  attempt: number,
  priorVerdict?: Verdict,
): Promise<Draft> {
  const revision =
    priorVerdict && priorVerdict.fixes.length
      ? `\n\nA reviewer rejected your previous attempt. Fix exactly these and try again:\n- ${priorVerdict.fixes.join("\n- ")}`
      : "";

  const prompt = `Write on behalf of this person — match their voice, never overclaim:
${profileText}

Task: ${loop.maker.instruction}

Opportunity:
Title: ${finding.title}
Summary: ${finding.summary}
Details: ${JSON.stringify(finding.meta)}${revision}

Return only the message text — no preamble, no quotes, no notes.`;

  const res = await llm.complete(prompt, { model: config.models.maker, maxTokens: 400, temperature: 0.7 });
  return { findingId: finding.id, attempt, content: res.text.trim() };
}
