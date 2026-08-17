import Anthropic from "@anthropic-ai/sdk";
import type { CompleteOptions, CompleteResult, LLMProvider } from "../types.js";
import { costUsd } from "./pricing.js";

// The real provider. Note how thin it is — the loop never imports this directly, it
// talks to the LLMProvider interface, so swapping in another model is a one-line change.
export class AnthropicProvider implements LLMProvider {
  name = "anthropic";
  private client: Anthropic;

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey });
  }

  async complete(prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
    const resp = await this.client.messages.create({
      model: opts.model,
      max_tokens: opts.maxTokens ?? 1024,
      temperature: opts.temperature ?? 0.7,
      ...(opts.system ? { system: opts.system } : {}),
      messages: [{ role: "user", content: prompt }],
    });

    const text = resp.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");

    const inputTokens = resp.usage.input_tokens;
    const outputTokens = resp.usage.output_tokens;
    return {
      text,
      model: opts.model,
      usage: { inputTokens, outputTokens, costUsd: costUsd(opts.model, inputTokens, outputTokens) },
    };
  }
}
