import type { ComeUp, Draft, Verdict } from "../types.js";
import type { Memory } from "../memory/store.js";
import type { BudgetedProvider } from "../llm/index.js";
import { loadLoops } from "../loop/registry.js";
import { discover } from "../sources/index.js";
import { triage } from "../agents/triage.js";
import { makeDraft } from "../agents/maker.js";
import { checkDraft } from "../agents/checker.js";

const MAX_ATTEMPTS = 2;

/**
 * The come-up loop's core (discover -> triage -> make -> check), callable on demand from the
 * chat. Same engine the scheduled heartbeat uses; here it runs the moment you ask for it.
 * Spend is still tracked through a real run, so the budget governor stays in force.
 */
export async function findComeUps(
  memory: Memory,
  llm: BudgetedProvider,
  opts?: { maxPicks?: number; query?: string; sources?: string[] },
): Promise<ComeUp[]> {
  const loop = loadLoops().find((l) => l.id === "come-up");
  if (!loop) throw new Error('loop "come-up" not found in loops/');
  const maxPicks = opts?.maxPicks ?? loop.triage.maxPicks;
  // The chat can override what to search for and where, so the hunt matches the actual request.
  const query = opts?.query ?? loop.discover.query;
  const sources = opts?.sources ?? loop.discover.sources;

  const runId = memory.startRun(loop.id);
  llm.setRun(runId);
  const comeups: ComeUp[] = [];
  let found = 0;
  try {
    const all = await discover(llm, loop.id, query, sources);
    found = all.length;
    all.forEach((f) => memory.saveFinding(f));

    const profile = memory.profileText();
    const scored = await triage(llm, loop, all, profile);
    const picks = scored.slice(0, maxPicks);

    for (const pick of picks) {
      let best: { draft: Draft; verdict: Verdict } | null = null;
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const draft = await makeDraft(llm, loop, pick, profile, attempt, best?.verdict);
        const verdict = await checkDraft(llm, loop, pick, draft, profile);
        if (!best || verdict.score > best.verdict.score) best = { draft, verdict };
        if (verdict.pass) break;
      }
      if (best?.verdict.pass) {
        const c: ComeUp = { finding: pick, draft: best.draft, verdict: best.verdict };
        memory.saveComeUp(c);
        comeups.push(c);
      }
    }
  } finally {
    memory.finishRun(runId, {
      status: "done",
      found,
      surfaced: comeups.length,
      cost: memory.spentThisRun(runId),
    });
    llm.setRun(null);
  }
  return comeups;
}
