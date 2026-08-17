import type { BudgetedProvider } from "../llm/index.js";
import { config } from "../config.js";
import { extractJson } from "../lib/json.js";

/** What the user actually wants — extracted from their message, not guessed from keywords. */
export interface Intent {
  search: boolean; // do they want a live opportunity hunt right now?
  kinds: string[]; // internship | hackathon | grant | bounty | fellowship | scholarship | job | gig
  query: string; // a search query tailored to exactly what they asked
  sources: string[]; // only sources that fit the kinds
}

const KNOWN_SOURCES = ["devpost", "websearch"];

/**
 * Read the message and decide precisely what to do. This is what makes Pulse search the WEB
 * for an internship instead of blindly hitting Devpost (a hackathon site). Small detail, big
 * difference: the search now matches the request.
 */
export async function classifyIntent(
  llm: BudgetedProvider,
  message: string,
  profileText: string,
): Promise<Intent> {
  const prompt = `Decide whether this message is asking you to go FIND real, current opportunities to apply to right now — and if so, exactly what kind and where to look.

Person:
${profileText}

Their message:
"""${message}"""

Available sources (pick ONLY what fits):
- "devpost": hackathons / coding competitions ONLY. Never for internships, grants, jobs, fellowships.
- "websearch": everything else — internships, grants, bounties, fellowships, scholarships, jobs, gigs (live web search).

Return ONLY json:
{
  "search": true|false,                 // true ONLY if they want opportunities found now
  "kinds": ["internship"],              // the specific kinds they asked for
  "query": "a specific query tailored to exactly what they asked, using detail from their message + profile",
  "sources": ["websearch"]              // ONLY sources matching the kinds; devpost ONLY when a hackathon is wanted
}`;

  const fallback: Intent = { search: false, kinds: [], query: message, sources: [] };
  let intent: Intent;
  try {
    const res = await llm.complete(prompt, { model: config.models.maker, maxTokens: 400, temperature: 0 });
    intent = extractJson<Intent>(res.text, fallback);
  } catch {
    return fallback;
  }

  // Guardrails so a sloppy classification can't search the wrong place.
  intent.kinds = Array.isArray(intent.kinds) ? intent.kinds : [];
  intent.sources = (Array.isArray(intent.sources) ? intent.sources : []).filter((s) => KNOWN_SOURCES.includes(s));
  if (!intent.kinds.includes("hackathon")) intent.sources = intent.sources.filter((s) => s !== "devpost");
  if (intent.search && intent.sources.length === 0) intent.sources = ["websearch"]; // safe default
  if (!intent.query) intent.query = message;
  return intent;
}
