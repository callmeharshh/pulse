import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { LoopConfig } from "../types.js";

const LOOPS_DIR = join(process.cwd(), "loops");

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Invalid loop config: ${msg}`);
}

/** Minimal validation — enough to fail loudly with a helpful message, not a silent bad run. */
function validate(raw: unknown, file: string): LoopConfig {
  const c = raw as Partial<LoopConfig>;
  assert(c && typeof c === "object", `${file} is not an object`);
  assert(typeof c.id === "string", `${file}: missing 'id'`);
  assert(typeof c.name === "string", `${file}: missing 'name'`);
  assert(c.schedule?.everyMinutes, `${file}: missing 'schedule.everyMinutes'`);
  assert(c.discover?.query, `${file}: missing 'discover.query'`);
  assert(Array.isArray(c.discover?.sources), `${file}: 'discover.sources' must be a list`);
  assert(c.triage?.maxPicks, `${file}: missing 'triage.maxPicks'`);
  assert(c.maker?.instruction, `${file}: missing 'maker.instruction'`);
  assert(c.checker?.rubric, `${file}: missing 'checker.rubric'`);
  return c as LoopConfig;
}

/** Load every loops/*.yaml into a typed config. This is the "loops-as-config" primitive. */
export function loadLoops(): LoopConfig[] {
  let files: string[];
  try {
    files = readdirSync(LOOPS_DIR).filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"));
  } catch {
    return [];
  }
  return files.map((f) => validate(parse(readFileSync(join(LOOPS_DIR, f), "utf8")), f));
}
