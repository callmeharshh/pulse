import type { Source } from "./index.js";
import { config } from "../config.js";
import { extractJsonArray } from "../lib/json.js";

// Grants / fellowships / bounties via Gemini grounded in live Google Search. This is the
// source that finds the long tail Devpost doesn't list. Real URLs come from the grounding.
interface SearchItem {
  title?: string;
  url?: string;
  summary?: string;
}

export const webSearchSource: Source = async ({ query, llm }) => {
  const prompt = `Using live web search, find current, REAL, currently-OPEN opportunities that MATCH THIS REQUEST precisely:
"${query}"

Match the request exactly: if it asks for internships, return internships (NOT grants or hackathons);
if grants, return grants; etc. Only include ones with a real application URL that look open right now.
Return ONLY a json array (max 6 items), nothing else:
[{"title": "...", "url": "https://...", "summary": "one line incl. type, amount/stipend, and deadline if known"}]`;

  const res = await llm.complete(prompt, {
    model: config.models.maker, // cheap model is fine; search does the heavy lifting
    grounded: true,
    maxTokens: 2048,
    temperature: 0,
  });

  const items = extractJsonArray<SearchItem>(res.text).filter(
    (it) => it.title && it.url && /^https?:\/\//.test(it.url),
  );

  // Gemini grounding hands back ugly proxy redirect URLs. Resolve each to its real
  // destination so the brief shows a clean, clickable link you can actually trust.
  return Promise.all(
    items.map(async (it) => ({
      title: it.title!.trim(),
      url: await resolveUrl(it.url!.trim()),
      source: "websearch",
      summary: (it.summary ?? "").trim(),
      meta: {},
    })),
  );
};

async function resolveUrl(url: string): Promise<string> {
  if (!/grounding-api-redirect/.test(url)) return url; // only Google's proxy links need this
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "user-agent": "Mozilla/5.0 (Pulse loop)" },
    });
    return res.url || url; // res.url is the final URL after redirects
  } catch {
    return url; // network/timeout — keep the working proxy link rather than break the run
  } finally {
    clearTimeout(timer);
  }
}
