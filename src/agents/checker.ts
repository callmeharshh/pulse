import type { Draft, LLMProvider, LoopConfig, ScoredFinding, Verdict } from "../types.js";
import { config } from "../config.js";
import { extractJson } from "../lib/json.js";

// The CHECKER. A DIFFERENT agent on a STRONGER model than the maker. It never wrote the
// draft, so it has no ego in it. This is the anti-slop gate — the loop only surfaces what
// passes here. Without this, "the loop said it's done" means nothing.
export async function checkDraft(
  llm: LLMProvider,
  loop: LoopConfig,
  finding: ScoredFinding,
  draft: Draft,
  profileText: string,
): Promise<Verdict> {
  const prompt = `You are a sharp, skeptical reviewer. You did NOT write this draft.

Person it's written for:
${profileText}

Opportunity: ${finding.title} — ${finding.summary}

Rubric (the contract):
${loop.checker.rubric}

Draft to grade:
"""
${draft.content}
"""

Pass only if it clears a bar of ${loop.checker.passThreshold}/10. Be honest, not nice.
Return ONLY json for the verdict:
{"score": <0-10>, "pass": <true|false>, "reasons": ["..."], "fixes": ["concrete edit", "..."]}`;

  const res = await llm.complete(prompt, { model: config.models.checker, maxTokens: 800, temperature: 0 });
  const fallback: Verdict = { score: -1, pass: false, reasons: ["__PARSE_FAILED__"], fixes: [] };
  const v = extractJson<Verdict>(res.text, fallback);
  if (v === fallback) {
    // A parse failure is a real problem (often truncation) — surface it, never fake a score.
    console.warn(`  ! checker JSON unparseable for "${finding.title.slice(0, 30)}": ${res.text.slice(0, 120)}`);
    return { score: 0, pass: false, reasons: ["checker output could not be parsed"], fixes: [] };
  }
  // Trust the rubric threshold over the model's self-reported pass flag.
  v.pass = Number(v.score) >= loop.checker.passThreshold;
  return v;
}
