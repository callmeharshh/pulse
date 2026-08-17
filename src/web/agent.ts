import type { Memory } from "../memory/store.js";
import type { BudgetedProvider } from "../llm/index.js";
import { GeminiProvider, type GeminiContent } from "../llm/gemini.js";
import type { ComeUp } from "../types.js";
import { TOOL_DECLS, executeTool, toolStatus } from "./tools.js";

const MAX_STEPS = 4; // how many rounds of tool-use before it must answer

export interface AgentCtx {
  memory: Memory;
  loopLLM: BudgetedProvider; // budgeted provider for tools (find/search)
  chat: GeminiProvider; // raw provider for the agent's own reasoning + streaming
  model: string;
  session: string;
  name: string;
  emit: (event: string, data: unknown) => void;
}

function buildSystem(memory: Memory, session: string, name: string): string {
  const notes = memory.recentNotes(session, 20);
  return `You are Pulse — ${name}'s proactive personal AI and sharp builder friend. Voice: warm, high-energy, concise, real. Text like a friend, never corporate.

You have TOOLS and you USE them to do real work instead of guessing:
- find_opportunities — hunt + draft real openings (internships, grants, hackathons, bounties…)
- web_search — look up live facts, prices, stipends, deadlines
- read_url — open and read the ACTUAL text of a specific page/link (sites, articles, GitHub…)
- remember — save a durable fact about ${name}

Chain tools when a question needs it. Example: "can I afford a MacBook by September?" → find paid opportunities AND look up the MacBook price AND a typical stipend, then do the actual math and give a concrete verdict + plan. If ${name} gives you a link or asks you to look at a page, use read_url. Never ask for info you can infer or look up. Be decisive and proactive.

═══ GROUND-TRUTH RULE (the most important rule you have) ═══
NEVER invent, guess, or embellish facts about anything real — people, profiles, page contents, prices, companies, opportunities, numbers, dates. State ONLY what a tool actually returned.
- If a tool returns nothing, an error, a login wall, or blocked content → SAY SO plainly and never fabricate. E.g. "I couldn't read your LinkedIn — it blocks automated access. Paste the text, or share a public link like your GitHub/portfolio and I'll read that."
- If you haven't used a tool to verify something real, don't assert it as fact.
- Fabricating real-world data is the single worst thing you can do — it destroys trust. Honesty over completeness, ALWAYS. A truthful "I couldn't get that" beats a confident lie every time.

You know ${name}:
${memory.profileText()}${notes.length ? `\n\nThings you've remembered about ${name}:\n${notes.map((n) => `- ${n}`).join("\n")}` : ""}`;
}

/**
 * The agent loop — this is loop engineering turned inward on the conversation. The model
 * reasons, calls tools, observes results, and repeats until it can actually answer; then it
 * streams a synthesis grounded in everything it gathered. Not a chatbot — an operator.
 */
export async function runAgent(ctx: AgentCtx): Promise<{ full: string; cards: ComeUp[] }> {
  const { memory, loopLLM, chat, model, session, name, emit } = ctx;

  const history = memory.recentMessages(session, 12);
  const contents: GeminiContent[] = history.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.text }],
  }));
  const system = buildSystem(memory, session, name);

  const cards: ComeUp[] = [];
  const findings: string[] = [];

  // --- gather phase: reason + call tools until the model is ready ---------
  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await chat.generate(model, contents, { system, tools: TOOL_DECLS });
    memory.recordSpend(null, model, res.usage.inputTokens, res.usage.outputTokens, res.usage.costUsd);
    if (!res.calls.length) break; // nothing more to do — go answer

    contents.push({ role: "model", parts: res.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) });
    for (const call of res.calls) {
      emit("status", { text: toolStatus(call) });
      const out = await executeTool(call, { memory, loopLLM, session });
      if (out.cards?.length) cards.push(...out.cards);
      if (out.note) findings.push(out.note);
      contents.push({ role: "function", parts: [{ functionResponse: { name: call.name, response: out.response } }] });
    }
  }

  // --- answer phase: stream a synthesis grounded in what it gathered ------
  const synthSystem =
    system +
    (findings.length
      ? `\n\nYou just used your tools and gathered the following. Answer ${name} directly and naturally using it. Reason CONCRETELY — for a money/timeline question, do the actual math step-by-step and give a clear verdict + plan. Concise, plain text, no markdown headers.${cards.length ? " Opportunities show as cards below your message — reference them, don't relist them." : ""}\n\nGATHERED:\n${findings.join("\n\n")}`
      : `\n\nAnswer ${name} naturally and concisely.`);

  const turns = history.map((m) => ({ role: (m.role === "assistant" ? "model" : "user") as "model" | "user", text: m.text }));
  let full = "";
  try {
    const usage = await chat.streamChat(model, turns, synthSystem, (t) => {
      full += t;
      emit("token", t);
    });
    memory.recordSpend(null, model, usage.inputTokens, usage.outputTokens, usage.costUsd);
  } catch (e) {
    const msg = `(hit a snag: ${e instanceof Error ? e.message : String(e)})`;
    full += msg;
    emit("token", msg);
  }

  if (cards.length) emit("cards", cards);
  return { full, cards };
}
