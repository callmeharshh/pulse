import type { Memory, FeedCard } from "../memory/store.js";
import type { BudgetedProvider } from "../llm/index.js";
import { GeminiProvider } from "../llm/gemini.js";
import { loadLoops } from "../loop/registry.js";
import { discover } from "../sources/index.js";
import { config } from "../config.js";

function comeUpLoop() {
  const loop = loadLoops().find((l) => l.id === "come-up");
  if (!loop) throw new Error('loop "come-up" not found');
  return loop;
}

/**
 * Refresh the feed: go discover live opportunities and store them. Cheap and fast (no
 * per-card drafting) so the scroll stays snappy — drafting happens only when you tap a card.
 */
export async function refreshFeed(memory: Memory, loopLLM: BudgetedProvider): Promise<number> {
  const loop = comeUpLoop();
  const found = await discover(loopLLM, loop.id, loop.discover.query, loop.discover.sources);
  found.forEach((f) => memory.saveFinding(f));
  return found.length;
}

export function getFeedPage(memory: Memory, limit: number, offset: number): FeedCard[] {
  return memory.listFindings(limit, offset);
}

/**
 * Stream a tailored outreach draft for ONE card, on demand. Fast (flash, streamed) so tapping
 * ✍️ feels instant — the dopamine moment: tap, watch it write your pitch.
 */
export async function streamFeedDraft(
  memory: Memory,
  chat: GeminiProvider,
  id: string,
  onToken: (t: string) => void,
): Promise<boolean> {
  const f = memory.getFinding(id);
  if (!f) {
    onToken("Couldn't find that opportunity anymore.");
    return false;
  }
  const loop = comeUpLoop();
  const system = `You write outreach on behalf of this person. ${loop.maker.instruction}

The person:
${memory.profileText()}

Rules: real voice, never invent achievements not in the profile, no bracketed placeholders, end with a clear ask. Plain text, ready to send.`;
  const userMsg = `Opportunity:
Title: ${f.title}
Summary: ${f.summary}
Details: ${JSON.stringify(f.meta)}

Write the outreach now. Return only the message text.`;

  const usage = await chat.streamChat(config.models.chat, [{ role: "user", text: userMsg }], system, onToken);
  memory.recordSpend(null, config.models.chat, usage.inputTokens, usage.outputTokens, usage.costUsd);
  return true;
}
