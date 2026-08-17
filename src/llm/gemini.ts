import type { CompleteOptions, CompleteResult, LLMProvider, Usage } from "../types.js";
import { costUsd } from "./pricing.js";

/** A single turn in a conversation, in Gemini's role vocabulary. */
export interface ChatTurn {
  role: "user" | "model";
  text: string;
}

/** A tool the model may call. */
export interface ToolDecl {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** Raw Gemini content (supports text, functionCall, and functionResponse parts). */
export interface GeminiContent {
  role: "user" | "model" | "function";
  parts: Record<string, unknown>[];
}

export interface GenResult {
  text: string;
  calls: { name: string; args: Record<string, unknown> }[];
  usage: Usage;
}

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const MAX_TRIES = 4;
const RETRIABLE = new Set([429, 500, 502, 503, 504]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The Gemini provider — raw fetch, no SDK. Proves the point of the provider shim: the loop
// doesn't change at all, we just teach it a new dialect. Two Gemini quirks handled here:
//  1. 2.5-flash "thinks" by default and those tokens eat the output budget -> disable it.
//  2. 2.5-pro can't stop thinking -> give it generous output room so the JSON survives.
//  3. thinking tokens are billed as output -> count them so the budget governor is honest.
export class GeminiProvider implements LLMProvider {
  name = "gemini";

  constructor(private apiKey: string) {}

  /**
   * Stream a chat reply token-by-token (Server-Sent Events). This is what makes the web UI
   * feel alive — words appear as the model thinks them, like texting a friend. Returns usage
   * so the caller can bill it. onToken fires for every chunk of text.
   */
  async streamChat(
    model: string,
    history: ChatTurn[],
    system: string,
    onToken: (t: string) => void,
  ): Promise<Usage> {
    const generationConfig: Record<string, unknown> = { temperature: 0.8, maxOutputTokens: 1024 };
    if (/2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 }; // snappy

    const body = {
      contents: history.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
      systemInstruction: { parts: [{ text: system }] },
      generationConfig,
    };

    const res = await fetch(`${BASE}/${model}:streamGenerateContent?alt=sse&key=${this.apiKey}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok || !res.body) {
      const err = (await res.json().catch(() => ({}))) as GeminiResponse;
      throw new Error(`Gemini stream ${res.status}: ${err.error?.message ?? "no body"}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let inTok = 0;
    let outTok = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? ""; // keep the partial last line for the next chunk
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data) continue;
        try {
          const j = JSON.parse(data) as GeminiResponse;
          for (const p of j.candidates?.[0]?.content?.parts ?? []) if (p.text) onToken(p.text);
          if (j.usageMetadata) {
            inTok = (j.usageMetadata.promptTokenCount ?? 0) + (j.usageMetadata.toolUsePromptTokenCount ?? 0);
            outTok = (j.usageMetadata.candidatesTokenCount ?? 0) + (j.usageMetadata.thoughtsTokenCount ?? 0);
          }
        } catch {
          /* ignore keep-alive / partial json */
        }
      }
    }
    return { inputTokens: inTok, outputTokens: outTok, costUsd: costUsd(model, inTok, outTok) };
  }

  /**
   * One turn of an agentic loop: send the conversation (+ any tool results so far) and the
   * available tools, get back either text or function calls. This is the primitive the agent
   * loops on — reason, call a tool, observe, repeat — until it has a real answer.
   */
  async generate(
    model: string,
    contents: GeminiContent[],
    opts: { system?: string; tools?: ToolDecl[] },
  ): Promise<GenResult> {
    const generationConfig: Record<string, unknown> = { temperature: 0.4, maxOutputTokens: 1024 };
    if (/2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };

    const body: Record<string, unknown> = { contents, generationConfig };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    if (opts.tools?.length) body.tools = [{ functionDeclarations: opts.tools }];

    const json = await this.request(model, body);
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const calls = parts
      .filter((p) => p.functionCall)
      .map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {} }));
    const text = parts
      .filter((p) => p.text)
      .map((p) => p.text)
      .join("");
    const u = json.usageMetadata ?? {};
    const inputTokens = (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0);
    const outputTokens = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    return { text, calls, usage: { inputTokens, outputTokens, costUsd: costUsd(model, inputTokens, outputTokens) } };
  }

  // Retry transient failures (429/5xx, network blips) with exponential backoff. A loop runs
  // unattended — a momentary "high demand" must not kill the whole run.
  private async request(model: string, body: Record<string, unknown>): Promise<GeminiResponse> {
    const url = `${BASE}/${model}:generateContent?key=${this.apiKey}`;
    let lastErr = "";
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
      let retriable = true; // transport/network errors are retriable by default
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = (await res.json().catch(() => ({}))) as GeminiResponse;
        if (res.ok && !json.error) return json;
        lastErr = `Gemini ${res.status}: ${json.error?.message ?? "unknown error"}`;
        retriable = RETRIABLE.has(res.status);
      } catch (e) {
        lastErr = e instanceof Error ? e.message : String(e);
        retriable = true;
      }
      // Decide OUTSIDE the try so a non-retriable failure never loops.
      if (!retriable || attempt === MAX_TRIES) throw new Error(lastErr);
      const backoff = 600 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
      console.log(`  …retry ${attempt}/${MAX_TRIES - 1} after ${backoff}ms (${lastErr.slice(0, 50)})`);
      await sleep(backoff);
    }
    throw new Error(lastErr);
  }

  async complete(prompt: string, opts: CompleteOptions): Promise<CompleteResult> {
    const model = opts.model;
    const thinks = /2\.5-pro/.test(model);
    let maxOutputTokens = opts.maxTokens ?? 1024;

    const generationConfig: Record<string, unknown> = {
      temperature: opts.temperature ?? 0.7,
      maxOutputTokens,
    };
    if (thinks) {
      // pro can't stop thinking and those tokens share the output budget — bound the thinking
      // and give the real answer (e.g. the verdict JSON) plenty of room so it never truncates.
      generationConfig.thinkingConfig = { thinkingBudget: 1024 };
      maxOutputTokens = Math.max(maxOutputTokens, 4096);
      generationConfig.maxOutputTokens = maxOutputTokens;
    } else if (/2\.5-flash/.test(model)) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 }; // flash maker/triage: no thinking, cheap
    }

    const body: Record<string, unknown> = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig,
    };
    if (opts.system) body.systemInstruction = { parts: [{ text: opts.system }] };
    // Grounding: let Gemini hit Google Search so discovery returns REAL, current results.
    if (opts.grounded) body.tools = [{ google_search: {} }];

    const json = await this.request(model, body);

    const finish = json.candidates?.[0]?.finishReason;
    if (finish && finish !== "STOP") {
      console.warn(`  ! gemini finishReason=${finish} on ${model} (output may be cut off)`);
    }
    const text = (json.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? "")
      .join("")
      .trim();

    const u = json.usageMetadata ?? {};
    // Bill honestly: prompt + tool-use prompt as input; output + hidden thinking as output.
    const inputTokens = (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0);
    const outputTokens = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    return {
      text,
      model,
      usage: { inputTokens, outputTokens, costUsd: costUsd(model, inputTokens, outputTokens) },
    };
  }
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string; functionCall?: { name: string; args?: Record<string, unknown> } }[] };
    finishReason?: string;
  }[];
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    toolUsePromptTokenCount?: number;
  };
  error?: { message?: string };
}
