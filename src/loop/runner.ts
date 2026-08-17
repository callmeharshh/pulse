import type { ComeUp, LoopConfig } from "../types.js";
import type { Memory } from "../memory/store.js";
import { BudgetedProvider, BudgetExceededError } from "../llm/index.js";
import type { Notifier } from "../connectors/index.js";
import { discover } from "../sources/index.js";
import { triage } from "../agents/triage.js";
import { makeDraft } from "../agents/maker.js";
import { checkDraft } from "../agents/checker.js";

const MAX_ATTEMPTS = 2; // maker gets one shot to fix what the checker flagged, then we move on.

/**
 * One pass of one loop. This is the whole control flow the essay describes, in one place:
 * find work -> decide what matters -> have one agent do it -> have another check it ->
 * write down what happened -> bring you only what's worth your attention.
 */
export async function runLoop(
  loop: LoopConfig,
  memory: Memory,
  llm: BudgetedProvider,
  notifier: Notifier,
): Promise<void> {
  const runId = memory.startRun(loop.id);
  llm.setRun(runId);
  const comeups: ComeUp[] = [];
  let found = 0;
  let status = "done";
  let note: string | undefined;

  console.log(`\n⏱  tick: ${loop.name}`);

  try {
    // 1. DISCOVER — reach into the world.
    const all = await discover(llm, loop.id, loop.discover.query, loop.discover.sources);
    const fresh = all.filter((f) => !memory.isSeen(f.id)); // memory dedupe: don't re-show
    fresh.forEach((f) => memory.saveFinding(f));
    found = fresh.length;
    console.log(`  found ${all.length}, ${fresh.length} new`);
    if (fresh.length === 0) {
      await notifier.send(`🔥 ${loop.name}`, "Nothing new today. (Quiet runs are good runs.)");
    } else {
      // 2. TRIAGE — firehose -> shortlist, on the cheap model.
      const profile = memory.profileText();
      const scored = await triage(llm, loop, fresh, profile);
      const picks = scored.slice(0, loop.triage.maxPicks);
      console.log(`  triaged -> top ${picks.length}: ${picks.map((p) => p.score.toFixed(1)).join(", ")}`);

      // 3. MAKE -> CHECK — for each pick, draft then grade; retry with the checker's fixes.
      // We keep the BEST attempt by score, so a retry that comes out worse never costs us a
      // better earlier draft. The checker, not the maker, decides what survives.
      for (const pick of picks) {
        let best: { draft: typeof comeups[number]["draft"]; verdict: typeof comeups[number]["verdict"] } | null = null;
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
          const draft = await makeDraft(llm, loop, pick, profile, attempt, best?.verdict);
          const verdict = await checkDraft(llm, loop, pick, draft, profile);
          console.log(`  • ${pick.title.slice(0, 38)}… attempt ${attempt}: ${verdict.pass ? "PASS" : "fail"} (${verdict.score})`);
          if (!best || verdict.score > best.verdict.score) best = { draft, verdict };
          if (verdict.pass) break;
        }
        if (best?.verdict.pass) {
          const c: ComeUp = { finding: pick, draft: best.draft, verdict: best.verdict };
          memory.saveComeUp(c); // remember it survived
          comeups.push(c);
        } else {
          memory.markStatus(pick.id, "dismissed"); // checker rejected it; don't send slop
        }
      }
      const brief = formatBrief(loop, comeups, fresh.length);
      await notifier.send(brief.title, brief.body);
    }
  } catch (e) {
    if (e instanceof BudgetExceededError) {
      status = "budget_halted";
      note = e.message;
      console.log(`  ⛔ ${e.message} — halting this run cleanly`);
      if (comeups.length) {
        const brief = formatBrief(loop, comeups, found, e.message);
        await notifier.send(brief.title, brief.body);
      }
    } else {
      status = "error";
      note = e instanceof Error ? e.message : String(e);
      console.error(`  ✖ ${note}`);
    }
  } finally {
    const cost = memory.spentThisRun(runId);
    memory.finishRun(runId, { status, found, surfaced: comeups.length, cost, note });
    llm.setRun(null);
    console.log(
      `  done: ${comeups.length} surfaced · $${cost.toFixed(4)} this run · $${memory.spentToday().toFixed(4)} today`,
    );
  }
}

/** Turn the survivors into the one message that lands in your pocket. Plain text so it
 *  reads well on any connector (phone push, chat, console) — no provider-specific markdown. */
function formatBrief(
  loop: LoopConfig,
  comeups: ComeUp[],
  freshCount: number,
  halt?: string,
): { title: string; body: string } {
  const title = `🔥 ${loop.name} — ${comeups.length} for you`;
  const lines: string[] = [`${comeups.length} worth your attention (of ${freshCount} new).`];
  if (halt) lines.push(`(stopped early — budget: ${halt})`);
  if (comeups.length === 0) {
    lines.push("", "Nothing cleared the bar today. No slop sent — that's the point.");
    return { title, body: lines.join("\n") };
  }
  comeups.forEach((c, i) => {
    lines.push(
      "",
      `${i + 1}. ${c.finding.title}  (fit ${c.finding.score.toFixed(1)} · check ${c.verdict.score})`,
      c.finding.url,
      "",
      "Draft:",
      c.draft.content,
    );
  });
  return { title, body: lines.join("\n") };
}
