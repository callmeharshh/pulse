// The vocabulary of the loop. Every primitive below speaks in these types.

/** A loop defined declaratively in loops/*.yaml — this is "loops-as-config". */
export interface LoopConfig {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  /** How often the heartbeat should run this loop. */
  schedule: { everyMinutes: number };
  /** What to look for in the world. */
  discover: {
    query: string;
    /** Source ids the discover step knows how to read. */
    sources: string[];
  };
  /** How to pick what's worth a human's attention. */
  triage: {
    maxPicks: number;
    /** Weights for the score (0..1 each); they need not sum to 1. */
    weights: { fit: number; deadline: number; effort: number; reward: number };
  };
  /** The agent that drafts. */
  maker: { instruction: string };
  /** The agent that grades the maker. The maker never grades itself. */
  checker: { rubric: string; passThreshold: number };
}

/** Something the discover step surfaced from the world. */
export interface Finding {
  id: string; // stable hash of source+url, used for dedupe across runs
  loopId: string;
  title: string;
  url: string;
  source: string;
  summary: string;
  /** Free-form extras a source attaches (prize, deadline, location...). */
  meta: Record<string, unknown>;
  createdAt: number;
}

/** A finding after triage scored and ranked it. */
export interface ScoredFinding extends Finding {
  score: number; // 0..10
  reasoning: string;
}

/** The maker's output for one finding. */
export interface Draft {
  findingId: string;
  attempt: number;
  content: string;
}

/** The checker's judgement of a draft. The gate that makes "done" mean something. */
export interface Verdict {
  score: number; // 0..10
  pass: boolean;
  reasons: string[];
  fixes: string[]; // concrete edits the maker should make if it failed
}

/** A finding that ran the full make->check gauntlet and is ready to surface. */
export interface ComeUp {
  finding: ScoredFinding;
  draft: Draft;
  verdict: Verdict;
}

/** Token + cost accounting for one model call. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface CompleteResult {
  text: string;
  usage: Usage;
  model: string;
}

export interface CompleteOptions {
  model: string;
  system?: string;
  maxTokens?: number;
  temperature?: number;
  /** Ask the provider to ground the answer in live web search (Gemini google_search). */
  grounded?: boolean;
}

/** Provider-agnostic LLM. Swap Claude for anything; the loop doesn't care. */
export interface LLMProvider {
  name: string;
  complete(prompt: string, opts: CompleteOptions): Promise<CompleteResult>;
}
