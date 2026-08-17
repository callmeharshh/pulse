import { config } from "../config.js";
import type { Memory } from "../memory/store.js";
import type { LLMProvider } from "../types.js";
import { AnthropicProvider } from "./anthropic.js";
import { GeminiProvider } from "./gemini.js";
import { MockProvider } from "./mock.js";
import { BudgetedProvider } from "./budget.js";

export { BudgetExceededError } from "./budget.js";
export type { BudgetedProvider } from "./budget.js";

/**
 * Build the provider the whole loop will use. Real model if a key is present, mock
 * otherwise — either way it's wrapped in the budget governor. The rest of the codebase
 * only ever sees a plain LLMProvider.
 */
export function buildProvider(memory: Memory): BudgetedProvider {
  let base: LLMProvider;
  switch (config.provider) {
    case "gemini":
      base = new GeminiProvider(config.geminiApiKey);
      break;
    case "anthropic":
      base = new AnthropicProvider(config.anthropicApiKey);
      break;
    default:
      base = new MockProvider();
  }
  return new BudgetedProvider(base, memory, config.budget);
}
