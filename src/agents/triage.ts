import type { Finding, LLMProvider, LoopConfig, ScoredFinding } from "../types.js";
import { config } from "../config.js";
import { extractJson } from "../lib/json.js";

// Triage = deciding what's worth a human's attention. Runs on the CHEAP model: it's a
// filter, not the finished product. This is where the firehose becomes a shortlist.
export async function triage(
  llm: LLMProvider,
  loop: LoopConfig,
  findings: Finding[],
  profileText: string,
): Promise<ScoredFinding[]> {
  const w = loop.triage.weights;
  const scored: ScoredFinding[] = [];

  for (const f of findings) {
    const prompt = `You are triaging opportunities for this person:
${profileText}

Score this opportunity from 0 to 10 on whether it deserves their attention, weighting:
- fit (match to who they are / what they chase): weight ${w.fit}
- deadline (closer + still doable = higher): weight ${w.deadline}
- effort (less effort for the reward = higher): weight ${w.effort}
- reward (prize / prestige / doors opened): weight ${w.reward}

Opportunity:
Title: ${f.title}
Summary: ${f.summary}
Details: ${JSON.stringify(f.meta)}

Return ONLY json for triage: {"score": <0-10 number>, "reasoning": "<one sentence>"}`;

    const res = await llm.complete(prompt, { model: config.models.maker, maxTokens: 200, temperature: 0 });
    const parsed = extractJson(res.text, { score: 0, reasoning: "unparseable triage response" });
    scored.push({ ...f, score: Math.max(0, Math.min(10, Number(parsed.score) || 0)), reasoning: parsed.reasoning });
  }

  return scored.sort((a, b) => b.score - a.score);
}
