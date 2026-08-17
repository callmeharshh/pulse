import type { ToolDecl } from "../llm/gemini.js";
import type { BudgetedProvider } from "../llm/index.js";
import type { Memory } from "../memory/store.js";
import type { ComeUp } from "../types.js";
import { config } from "../config.js";
import { findComeUps } from "./comeups.js";

/** The tools the agent can call. Descriptions matter — they're how the model decides. */
export const TOOL_DECLS: ToolDecl[] = [
  {
    name: "find_opportunities",
    description:
      "Search the live web + Devpost for REAL, currently-open opportunities to apply to (internships, grants, bounties, fellowships, scholarships, jobs, gigs, hackathons), draft outreach for the best, and show them as cards. Use whenever the user wants things to pursue.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "a specific query tailored to exactly what they want, using their profile" },
        kinds: {
          type: "array",
          items: { type: "string" },
          description: "kinds wanted, e.g. internship, grant, hackathon, bounty, fellowship, scholarship, job",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "web_search",
    description:
      "Look up a specific live fact, number, price, stipend, or deadline from the web (e.g. 'price of MacBook M5 Air in India', 'typical web3 internship stipend'). Use when you need real facts to reason or plan.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "the factual question to look up" } },
      required: ["query"],
    },
  },
  {
    name: "read_url",
    description:
      "Open and read the ACTUAL text of a specific web page (a site, article, GitHub profile, repo, docs). Use whenever the user gives a link or asks you to look at a specific page. Returns the real page content. Note: some sites block bots or need login (LinkedIn always; X/Twitter often) — if blocked, you MUST say you couldn't read it and never invent its contents.",
    parameters: {
      type: "object",
      properties: { url: { type: "string", description: "the full http(s) URL to read" } },
      required: ["url"],
    },
  },
  {
    name: "remember",
    description:
      "Save a durable fact about the user (a goal, deadline, preference, decision) so you recall it in future chats. Use sparingly, only for things worth keeping.",
    parameters: {
      type: "object",
      properties: { note: { type: "string", description: "the fact to remember, concise" } },
      required: ["note"],
    },
  },
];

export interface ToolCtx {
  memory: Memory;
  loopLLM: BudgetedProvider;
  session: string;
}

export interface ToolResult {
  response: Record<string, unknown>; // goes back to the model
  note?: string; // human-readable result fed into the final synthesis
  cards?: ComeUp[]; // opportunities to render in the UI
}

/** A short, friendly line describing what the agent is doing — shown live in the UI. */
export function toolStatus(call: { name: string; args: Record<string, unknown> }): string {
  if (call.name === "find_opportunities") {
    const k = Array.isArray(call.args.kinds) && call.args.kinds.length ? call.args.kinds.join(" / ") : "opportunities";
    return `💼 hunting ${k} + drafting outreach…`;
  }
  if (call.name === "web_search") return `🔎 looking up: ${String(call.args.query ?? "").slice(0, 50)}…`;
  if (call.name === "read_url") {
    let host = String(call.args.url ?? "");
    try { host = new URL(host).hostname.replace(/^www\./, ""); } catch { /* keep raw */ }
    return `📄 reading ${host}…`;
  }
  if (call.name === "remember") return `🧠 noting that for later…`;
  return "⚙️ working…";
}

export async function executeTool(
  call: { name: string; args: Record<string, unknown> },
  ctx: ToolCtx,
): Promise<ToolResult> {
  const { memory, loopLLM, session } = ctx;
  try {
    if (call.name === "find_opportunities") {
      const query = String(call.args.query ?? "opportunities for me");
      const kinds = Array.isArray(call.args.kinds) ? call.args.kinds.map(String) : [];
      const wantsHackathon = kinds.includes("hackathon");
      const wantsOther = kinds.length === 0 || kinds.some((k) => k !== "hackathon");
      const sources = [...(wantsHackathon ? ["devpost"] : []), ...(wantsOther ? ["websearch"] : [])];
      const cards = await findComeUps(memory, loopLLM, { query, sources: sources.length ? sources : ["websearch"], maxPicks: 3 });
      const items = cards.map((c) => ({ title: c.finding.title, url: c.finding.url, fit: Number(c.finding.score.toFixed(1)) }));
      return {
        response: { count: cards.length, items },
        note: cards.length
          ? `Opportunities found for "${query}":\n` +
            cards.map((c) => `• ${c.finding.title} — ${c.finding.summary} (${c.finding.url})`).join("\n")
          : `No opportunities cleared the quality bar for "${query}".`,
        cards,
      };
    }

    if (call.name === "web_search") {
      const q = String(call.args.query ?? "");
      const res = await loopLLM.complete(
        `Answer factually using live web search. Be concise (1-3 sentences) with specific numbers/dates. Question: ${q}`,
        { model: config.models.maker, grounded: true, maxTokens: 1024, temperature: 0 },
      );
      const text = res.text.trim().slice(0, 1200);
      return { response: { result: text }, note: `Web lookup "${q}": ${text}` };
    }

    if (call.name === "read_url") {
      const url = String(call.args.url ?? "").trim();
      if (!/^https?:\/\//.test(url)) return { response: { ok: false, error: "need a full http(s) url" } };
      const text = await fetchReadable(url);
      // LinkedIn (and similar) serve a login wall to bots — detect it and refuse to pretend.
      const wall = /linkedin\.com/i.test(url) && /Sign Up \| LinkedIn|Agree & Join|Join LinkedIn/i.test(text);
      if (wall) {
        return {
          response: { url, ok: false, blocked: true },
          note: `Could NOT read ${url}: only reached LinkedIn's login wall. LinkedIn blocks automated reading, so the real profile is unavailable. Do NOT invent its contents — tell the user honestly and suggest they paste the text or share a public link (GitHub, personal site, portfolio).`,
        };
      }
      if (!text || text.length < 40) {
        return {
          response: { url, ok: false },
          note: `Could NOT read ${url}: no usable content (the site likely blocks bots or needs login). Do NOT invent contents — say so and suggest an alternative.`,
        };
      }
      const content = text.slice(0, 6000);
      return { response: { url, ok: true, content }, note: `Read ${url} — REAL page content:\n${content}` };
    }

    if (call.name === "remember") {
      const note = String(call.args.note ?? "").trim();
      if (note) memory.saveNote(session, note);
      return { response: { saved: true } };
    }

    return { response: { error: `unknown tool ${call.name}` } };
  } catch (e) {
    return { response: { error: e instanceof Error ? e.message : String(e) } };
  }
}

/** Read a page's real text: Jina Reader first (renders JS, returns clean markdown, no key),
 *  raw fetch + tag-strip as fallback. Returns "" if nothing usable came back. */
async function fetchReadable(url: string): Promise<string> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    const r = await fetch(`https://r.jina.ai/${url}`, { signal: ctrl.signal, headers: { accept: "text/plain" } });
    clearTimeout(timer);
    if (r.ok) {
      const txt = (await r.text()).trim();
      if (txt.length > 40) return txt;
    }
  } catch {
    /* fall through to raw fetch */
  }
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url, { signal: ctrl.signal, redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (Pulse)" } });
    clearTimeout(timer);
    const html = await r.text();
    return html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}
