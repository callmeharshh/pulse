import "dotenv/config";

// One place that reads the environment, so nothing else has to touch process.env.
// Everything has a safe default: Pulse runs with an empty .env (mock LLM, console output).

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

function str(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export const config = {
  anthropicApiKey: str("ANTHROPIC_API_KEY"),
  geminiApiKey: str("GEMINI_API_KEY"),

  budget: {
    perRunUsd: num("PULSE_BUDGET_USD_PER_RUN", 0.5),
    perDayUsd: num("PULSE_BUDGET_USD_PER_DAY", 2.0),
  },

  models: {
    maker: str("PULSE_MODEL_MAKER", "claude-haiku-4-5-20251001"),
    checker: str("PULSE_MODEL_CHECKER", "claude-sonnet-4-6"),
    chat: str("PULSE_MODEL_CHAT", "gemini-2.5-flash"), // fast, snappy for real-time conversation
  },

  web: {
    port: num("PORT", 3000),
  },

  telegram: {
    botToken: str("TELEGRAM_BOT_TOKEN"),
    chatId: str("TELEGRAM_CHAT_ID"),
  },

  ntfy: {
    topic: str("NTFY_TOPIC"),
    server: str("NTFY_SERVER", "https://ntfy.sh"),
  },

  heartbeatMinutes: num("PULSE_HEARTBEAT_MINUTES", 1440),

  /** Which real provider to use, or "mock" when no key is set. Gemini wins if both are present. */
  get provider(): "gemini" | "anthropic" | "mock" {
    if (this.geminiApiKey.length > 0) return "gemini";
    if (this.anthropicApiKey.length > 0) return "anthropic";
    return "mock";
  },
  /** True when we have a real key; otherwise the mock provider runs so you can see the loop. */
  get hasLLM(): boolean {
    return this.provider !== "mock";
  },
  get hasTelegram(): boolean {
    return this.telegram.botToken.length > 0 && this.telegram.chatId.length > 0;
  },
  get hasNtfy(): boolean {
    return this.ntfy.topic.length > 0;
  },
} as const;

export const DB_PATH = "pulse.db";
