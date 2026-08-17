import type { CompleteOptions, CompleteResult, LLMProvider } from "../types.js";
import type { Memory } from "../memory/store.js";

/** Thrown when a call would push spend past a ceiling. The loop catches this and halts cleanly. */
export class BudgetExceededError extends Error {
  constructor(public scope: "run" | "day", public spent: number, public limit: number) {
    super(`Budget exceeded (${scope}): $${spent.toFixed(4)} >= $${limit.toFixed(2)}`);
    this.name = "BudgetExceededError";
  }
}

/**
 * The governor. It wraps ANY provider and is itself an LLMProvider, so the loop can't
 * tell the difference — every model call is forced through the ceiling check. This is
 * the structural answer to "loops can burn tokens": a runaway loop physically cannot
 * spend past the line you drew.
 */
export class BudgetedProvider implements LLMProvider {
  name: string;
  private runId: number | null = null;

  constructor(
    private inner: LLMProvider,
    private memory: Memory,
    private limits: { perRunUsd: number; perDayUsd: number },
  ) {
    this.name = `budgeted(${inner.name})`;
  }

  /** Tag subsequent spend to a run so per-run ceilings work. */
  setRun(runId: number | null): void {
    this.runId = runId;
  }

  async complete(prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
    // Check BEFORE spending. We refuse the call rather than discover we overspent after.
    const day = this.memory.spentToday();
    if (day >= this.limits.perDayUsd) {
      throw new BudgetExceededError("day", day, this.limits.perDayUsd);
    }
    if (this.runId !== null) {
      const run = this.memory.spentThisRun(this.runId);
      if (run >= this.limits.perRunUsd) {
        throw new BudgetExceededError("run", run, this.limits.perRunUsd);
      }
    }

    const result = await this.inner.complete(prompt, opts);
    this.memory.recordSpend(
      this.runId,
      result.model,
      result.usage.inputTokens,
      result.usage.outputTokens,
      result.usage.costUsd,
    );
    return result;
  }
}
