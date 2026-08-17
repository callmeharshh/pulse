import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { config } from "../config.js";
import { Memory } from "../memory/store.js";
import { buildProvider } from "../llm/index.js";
import { GeminiProvider } from "../llm/gemini.js";
import { runAgent } from "./agent.js";
import { refreshFeed, getFeedPage, streamFeedDraft } from "./feed.js";

const FEED_PAGE = 12;

// --- one-time setup -------------------------------------------------------
const memory = new Memory();
seedProfile(memory);
const loopLLM = buildProvider(memory); // budgeted provider for the agent's tools
const chatLLM = config.provider === "gemini" ? new GeminiProvider(config.geminiApiKey) : null;
const NAME = memory.getProfile().name || "you";

const INDEX_HTML = readFileSync(join(process.cwd(), "public", "index.html"), "utf8");

// --- server ---------------------------------------------------------------
const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(INDEX_HTML);
      return;
    }
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, provider: config.provider }));
      return;
    }
    if (req.method === "POST" && req.url === "/chat") {
      await handleChat(req, res);
      return;
    }
    if (req.method === "GET" && req.url?.startsWith("/feed")) {
      await handleFeed(req, res);
      return;
    }
    if (req.method === "POST" && req.url === "/draft") {
      await handleDraft(req, res);
      return;
    }
    if (req.method === "POST" && req.url === "/save") {
      const body = await readJson(req);
      memory.setSaved(String(body.id || ""), !!body.saved);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method === "GET" && req.url === "/saved") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ cards: memory.listSaved() }));
      return;
    }
    res.writeHead(404).end("not found");
  } catch (e) {
    console.error("server error:", e);
    if (!res.headersSent) res.writeHead(500).end("error");
  }
});

server.listen(config.web.port, () => {
  console.log(`\n  Pulse web UI  →  http://localhost:${config.web.port}`);
  console.log(`  provider: ${config.provider}  ·  budget: $${config.budget.perDayUsd}/day`);
  console.log(`  share it: npx cloudflared tunnel --url http://localhost:${config.web.port}\n`);
});

// --- chat handler ---------------------------------------------------------
async function handleChat(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  const session = String(body.session || "default").slice(0, 64);
  const message = String(body.message || "").trim();
  if (!message) {
    res.writeHead(400).end("empty message");
    return;
  }

  // Server-Sent Events: stream tokens + (optionally) opportunity cards.
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  memory.saveMessage(session, "user", message);

  // Hard budget gate — same ceiling the loop respects.
  if (memory.spentToday() >= config.budget.perDayUsd) {
    const msg = `I've hit today's spending ceiling ($${config.budget.perDayUsd}) — that's the budget governor doing its job so I never run away with your tokens. Bump PULSE_BUDGET_USD_PER_DAY to keep going. 💸`;
    send("token", msg);
    memory.saveMessage(session, "assistant", msg);
    send("done", {});
    res.end();
    return;
  }

  if (!chatLLM) {
    const msg = "I'm running without a model key, so I can't really think yet — set GEMINI_API_KEY and restart. 🙂";
    send("token", msg);
    memory.saveMessage(session, "assistant", msg);
    send("done", {});
    res.end();
    return;
  }

  // Hand off to the agent: it reasons, calls tools, and streams the answer.
  const { full } = await runAgent({
    memory,
    loopLLM,
    chat: chatLLM,
    model: config.models.chat,
    session,
    name: NAME,
    emit: send,
  });

  memory.saveMessage(session, "assistant", full);
  send("done", {});
  res.end();
}

// --- feed handlers --------------------------------------------------------
async function handleFeed(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/feed", "http://x");
  const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
  const wantRefresh = url.searchParams.get("refresh") === "1";

  // Refresh on explicit pull, or when the feed is empty (first ever load).
  let refreshed = 0;
  if ((wantRefresh || memory.countFindings() === 0) && memory.spentToday() < config.budget.perDayUsd) {
    try {
      refreshed = await refreshFeed(memory, loopLLM);
    } catch (e) {
      console.warn("feed refresh failed:", e instanceof Error ? e.message : e);
    }
  }
  const cards = getFeedPage(memory, FEED_PAGE, offset);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ cards, refreshed, total: memory.countFindings() }));
}

async function handleDraft(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await readJson(req);
  const id = String(body.id ?? "");
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  if (!chatLLM) {
    send("token", "Set GEMINI_API_KEY to draft for real. 🙂");
    send("done", {});
    res.end();
    return;
  }
  if (memory.spentToday() >= config.budget.perDayUsd) {
    send("token", `Hit today's $${config.budget.perDayUsd} budget ceiling — bump it to keep drafting. 💸`);
    send("done", {});
    res.end();
    return;
  }
  try {
    await streamFeedDraft(memory, chatLLM, id, (t) => send("token", t));
  } catch (e) {
    send("token", `\n\n(couldn't draft this one: ${e instanceof Error ? e.message : String(e)})`);
  }
  send("done", {});
  res.end();
}

// --- helpers --------------------------------------------------------------
function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(b || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

function seedProfile(mem: Memory): void {
  try {
    const data = parse(readFileSync(join(process.cwd(), "profile.yaml"), "utf8")) as Record<string, unknown>;
    for (const [k, v] of Object.entries(data ?? {})) mem.setProfile(k, String(v));
  } catch {
    /* no profile.yaml — fine */
  }
}
