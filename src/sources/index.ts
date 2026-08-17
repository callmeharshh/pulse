import type { Finding, LLMProvider } from "../types.js";
import { stableId } from "../lib/id.js";
import { sampleSource } from "./sample.js";
import { devpostSource } from "./devpost.js";
import { webSearchSource } from "./websearch.js";

/** What a source receives. It gets the LLM too, so web-search sources can ground in reality. */
export interface DiscoverArgs {
  loopId: string;
  query: string;
  llm: LLMProvider;
}
export type RawFinding = Omit<Finding, "id" | "loopId" | "createdAt">;

/** A source turns a query into raw findings. Register real scrapers / APIs here. */
export type Source = (args: DiscoverArgs) => Promise<RawFinding[]>;

const SOURCES: Record<string, Source> = {
  sample: sampleSource, // offline demo data
  devpost: devpostSource, // live hackathons (real API, no auth)
  websearch: webSearchSource, // grants/fellowships via Gemini + Google Search
};

/**
 * Run the requested sources and return fully-formed findings. Each source is isolated:
 * if one API is down or rate-limited, the others still deliver. A loop that dies because
 * one source hiccuped is a fragile loop.
 */
export async function discover(
  llm: LLMProvider,
  loopId: string,
  query: string,
  sourceIds: string[],
): Promise<Finding[]> {
  const out: Finding[] = [];
  for (const id of sourceIds) {
    const src = SOURCES[id];
    if (!src) {
      console.warn(`  ! unknown source "${id}" — skipping`);
      continue;
    }
    try {
      const raw = await src({ loopId, query, llm });
      for (const r of raw) out.push({ ...r, id: stableId(r.source, r.url), loopId, createdAt: Date.now() });
      console.log(`  · ${id}: ${raw.length}`);
    } catch (e) {
      console.warn(`  ! source "${id}" failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}
