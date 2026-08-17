import type { LoopConfig } from "../types.js";

/**
 * The heartbeat. This is what makes a loop a *loop* and not a thing you ran once. Each loop
 * ticks on its own cadence; you are no longer the one poking the agent — the timer is.
 */
export function startHeartbeat(loops: LoopConfig[], tick: (loop: LoopConfig) => Promise<void>): void {
  const enabled = loops.filter((l) => l.enabled);
  for (const loop of enabled) {
    const ms = loop.schedule.everyMinutes * 60_000;
    void tick(loop); // fire once on boot so you don't wait a full cycle
    setInterval(() => void tick(loop), ms);
    console.log(`♥ heartbeat: "${loop.name}" every ${loop.schedule.everyMinutes} min`);
  }
  console.log(`\nPulse is alive. ${enabled.length} loop(s) running. Ctrl-C to stop.\n`);
}
