// USD per 1,000,000 tokens. These are ESTIMATES — verify against current pricing and tune.
// The budget governor uses these to turn token counts into dollars.
interface Price {
  inPerM: number;
  outPerM: number;
}

const PRICES: Record<string, Price> = {
  "claude-haiku-4-5-20251001": { inPerM: 1, outPerM: 5 },
  "claude-sonnet-4-6": { inPerM: 3, outPerM: 15 },
  "claude-opus-4-8": { inPerM: 15, outPerM: 75 },
  // Gemini (estimates — output price covers thinking tokens too).
  "gemini-2.5-flash": { inPerM: 0.3, outPerM: 2.5 },
  "gemini-2.5-flash-lite": { inPerM: 0.1, outPerM: 0.4 },
  "gemini-2.5-pro": { inPerM: 1.25, outPerM: 10 },
  "gemini-2.0-flash": { inPerM: 0.1, outPerM: 0.4 },
};

// If a model isn't in the table, fall back to a conservative (expensive) guess so the
// governor errs toward caution rather than under-counting spend.
const FALLBACK: Price = { inPerM: 15, outPerM: 75 };

export function costUsd(model: string, inputTokens: number, outputTokens: number): number {
  const p = PRICES[model] ?? FALLBACK;
  return (inputTokens * p.inPerM + outputTokens * p.outPerM) / 1_000_000;
}
