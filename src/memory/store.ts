import type Database from "better-sqlite3";
import { openDb } from "./db.js";
import type { ComeUp, Finding } from "../types.js";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** A findings row as stored. */
interface FindingRow {
  id: string;
  loop_id: string;
  title: string;
  url: string;
  source: string;
  summary: string;
  meta: string;
  saved: number;
  created_at: number;
}

/** A finding shaped for the feed UI. */
export interface FeedCard {
  id: string;
  title: string;
  url: string;
  source: string;
  summary: string;
  meta: Record<string, unknown>;
  saved: boolean;
  createdAt: number;
}

/** The typed front door to the spine. Everything that persists goes through here. */
export class Memory {
  readonly db: Database.Database;

  constructor(path?: string) {
    this.db = openDb(path);
  }

  // --- profile: who you are -------------------------------------------------
  setProfile(key: string, value: string): void {
    this.db
      .prepare(`INSERT INTO profile(key,value) VALUES(?,?)
                ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
      .run(key, value);
  }

  getProfile(): Record<string, string> {
    const rows = this.db.prepare(`SELECT key, value FROM profile`).all() as {
      key: string;
      value: string;
    }[];
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  }

  /** A readable block to drop into a prompt so the agents know you. */
  profileText(): string {
    const p = this.getProfile();
    const keys = Object.keys(p);
    if (keys.length === 0) return "(no profile set yet)";
    return keys.map((k) => `- ${k}: ${p[k]}`).join("\n");
  }

  // --- findings: what's been seen ------------------------------------------
  isSeen(id: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM findings WHERE id=?`).get(id);
  }

  saveFinding(f: Finding): void {
    this.db
      .prepare(`INSERT OR IGNORE INTO findings
                (id, loop_id, title, url, source, summary, meta, status, created_at)
                VALUES (@id,@loopId,@title,@url,@source,@summary,@meta,'new',@createdAt)`)
      .run({ ...f, meta: JSON.stringify(f.meta) });
  }

  markStatus(id: string, status: "surfaced" | "dismissed" | "acted"): void {
    this.db.prepare(`UPDATE findings SET status=? WHERE id=?`).run(status, id);
  }

  // --- feed: the scrollable card store -------------------------------------
  private toCard(r: FindingRow): FeedCard {
    return {
      id: r.id,
      title: r.title,
      url: r.url,
      source: r.source,
      summary: r.summary,
      meta: JSON.parse(r.meta || "{}"),
      saved: !!r.saved,
      createdAt: r.created_at,
    };
  }

  countFindings(): number {
    return (this.db.prepare(`SELECT COUNT(*) AS c FROM findings`).get() as { c: number }).c;
  }

  listFindings(limit: number, offset: number): FeedCard[] {
    const rows = this.db
      .prepare(`SELECT * FROM findings ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(limit, offset) as FindingRow[];
    return rows.map((r) => this.toCard(r));
  }

  getFinding(id: string): FeedCard | null {
    const r = this.db.prepare(`SELECT * FROM findings WHERE id=?`).get(id) as FindingRow | undefined;
    return r ? this.toCard(r) : null;
  }

  setSaved(id: string, saved: boolean): void {
    this.db.prepare(`UPDATE findings SET saved=? WHERE id=?`).run(saved ? 1 : 0, id);
  }

  listSaved(): FeedCard[] {
    const rows = this.db
      .prepare(`SELECT * FROM findings WHERE saved=1 ORDER BY created_at DESC, id DESC`)
      .all() as FindingRow[];
    return rows.map((r) => this.toCard(r));
  }

  // --- comeups: what survived the gauntlet ---------------------------------
  saveComeUp(c: ComeUp): void {
    this.db
      .prepare(`INSERT OR REPLACE INTO comeups
                (finding_id, score, draft, verdict, created_at)
                VALUES (?,?,?,?,?)`)
      .run(c.finding.id, c.finding.score, c.draft.content, JSON.stringify(c.verdict), Date.now());
    this.markStatus(c.finding.id, "surfaced");
  }

  // --- messages: the conversation ------------------------------------------
  saveMessage(session: string, role: "user" | "assistant", text: string): void {
    this.db
      .prepare(`INSERT INTO messages(session, role, text, created_at) VALUES(?,?,?,?)`)
      .run(session, role, text, Date.now());
  }

  recentMessages(session: string, limit = 12): { role: "user" | "assistant"; text: string }[] {
    const rows = this.db
      .prepare(`SELECT role, text FROM messages WHERE session=? ORDER BY id DESC LIMIT ?`)
      .all(session, limit) as { role: "user" | "assistant"; text: string }[];
    return rows.reverse(); // chronological order for the model
  }

  // --- notes: what the agent chose to remember about you -------------------
  saveNote(session: string, text: string): void {
    this.db.prepare(`INSERT INTO notes(session, text, created_at) VALUES(?,?,?)`).run(session, text, Date.now());
  }

  recentNotes(session: string, limit = 20): string[] {
    const rows = this.db
      .prepare(`SELECT text FROM notes WHERE session=? ORDER BY id DESC LIMIT ?`)
      .all(session, limit) as { text: string }[];
    return rows.reverse().map((r) => r.text);
  }

  // --- runs: the audit trail -----------------------------------------------
  startRun(loopId: string): number {
    const info = this.db
      .prepare(`INSERT INTO runs(loop_id, started_at) VALUES(?,?)`)
      .run(loopId, Date.now());
    return Number(info.lastInsertRowid);
  }

  finishRun(
    runId: number,
    r: { status: string; found: number; surfaced: number; cost: number; note?: string },
  ): void {
    this.db
      .prepare(`UPDATE runs SET finished_at=?, status=?, found=?, surfaced=?, cost_usd=?, note=?
                WHERE id=?`)
      .run(Date.now(), r.status, r.found, r.surfaced, r.cost, r.note ?? null, runId);
  }

  // --- spend: the money ledger the budget governor reads -------------------
  recordSpend(runId: number | null, model: string, inTok: number, outTok: number, cost: number): void {
    this.db
      .prepare(`INSERT INTO spend(run_id, day, model, input_tokens, output_tokens, cost_usd, at)
                VALUES(?,?,?,?,?,?,?)`)
      .run(runId, today(), model, inTok, outTok, cost, Date.now());
  }

  spentThisRun(runId: number): number {
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(cost_usd),0) AS s FROM spend WHERE run_id=?`)
      .get(runId) as { s: number };
    return row.s;
  }

  spentToday(): number {
    const row = this.db
      .prepare(`SELECT COALESCE(SUM(cost_usd),0) AS s FROM spend WHERE day=?`)
      .get(today()) as { s: number };
    return row.s;
  }
}
