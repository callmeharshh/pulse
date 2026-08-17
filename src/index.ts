import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { config } from "./config.js";
import { Memory } from "./memory/store.js";
import { buildProvider } from "./llm/index.js";
import { buildNotifier } from "./connectors/index.js";
import { loadLoops } from "./loop/registry.js";
import { runLoop } from "./loop/runner.js";
import { startHeartbeat } from "./loop/scheduler.js";

/** Load profile.yaml into the memory spine so the agents know who they work for. */
function seedProfile(memory: Memory): void {
  const path = join(process.cwd(), "profile.yaml");
  if (!existsSync(path)) return;
  const data = parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  for (const [k, v] of Object.entries(data ?? {})) memory.setProfile(k, String(v));
}

async function main(): Promise<void> {
  const once = process.argv.includes("--once");

  console.log("┌─ Pulse ── build the loop, stay the engineer ─────────────");
  console.log(`│ provider: ${config.provider}${config.hasLLM ? ` (${config.models.maker} / ${config.models.checker})` : " — set GEMINI_API_KEY or ANTHROPIC_API_KEY for real"}`);
  const out = config.hasNtfy
    ? `ntfy (${config.ntfy.server}/${config.ntfy.topic})`
    : config.hasTelegram
      ? "telegram"
      : "console (set NTFY_TOPIC to push to your phone)";
  console.log(`│ output:   ${out}`);
  console.log(`│ budget:   $${config.budget.perRunUsd}/run · $${config.budget.perDayUsd}/day`);
  console.log("└──────────────────────────────────────────────────────────");

  const memory = new Memory();
  seedProfile(memory);
  const llm = buildProvider(memory);
  const notifier = buildNotifier();

  const loops = loadLoops();
  if (loops.length === 0) {
    console.error("No loops found in loops/*.yaml. Nothing to run.");
    process.exit(1);
  }

  const tick = (loop: typeof loops[number]) => runLoop(loop, memory, llm, notifier);

  if (once) {
    // `npm run tick` — run every enabled loop one time, then exit. Great for cron / testing.
    for (const loop of loops.filter((l) => l.enabled)) await tick(loop);
    memory.db.close();
    return;
  }

  // `npm start` — stay alive and tick on the schedule.
  startHeartbeat(loops, tick);
}

main().catch((e) => {
  console.error("fatal:", e);
  process.exit(1);
});
