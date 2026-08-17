import Database from "better-sqlite3";
import { DB_PATH } from "../config.js";

// The memory spine. The model forgets everything between runs — so state lives here, on
// disk, not in any conversation. This schema IS the loop's long-term memory.

export function openDb(path = DB_PATH): Database.Database {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    -- Who you are. The loop reads this every run so it never re-derives you from zero.
    CREATE TABLE IF NOT EXISTS profile (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- Everything discovery has ever surfaced. The 'id' is a stable hash so the same
    -- opportunity seen tomorrow is recognised, not re-shown. This is how the loop
    -- "remembers what it tried".
    CREATE TABLE IF NOT EXISTS findings (
      id         TEXT PRIMARY KEY,
      loop_id    TEXT NOT NULL,
      title      TEXT NOT NULL,
      url        TEXT NOT NULL,
      source     TEXT NOT NULL,
      summary    TEXT NOT NULL,
      meta       TEXT NOT NULL DEFAULT '{}',
      status     TEXT NOT NULL DEFAULT 'new', -- new | surfaced | dismissed | acted
      saved      INTEGER NOT NULL DEFAULT 0,  -- bookmarked in the feed
      created_at INTEGER NOT NULL
    );

    -- A finding that survived make->check, with its draft and the checker's verdict.
    CREATE TABLE IF NOT EXISTS comeups (
      finding_id TEXT PRIMARY KEY REFERENCES findings(id),
      score      REAL NOT NULL,
      draft      TEXT NOT NULL,
      verdict    TEXT NOT NULL, -- json
      created_at INTEGER NOT NULL
    );

    -- One row per heartbeat tick. The audit trail of the loop running itself.
    CREATE TABLE IF NOT EXISTS runs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      loop_id     TEXT NOT NULL,
      started_at  INTEGER NOT NULL,
      finished_at INTEGER,
      status      TEXT NOT NULL DEFAULT 'running', -- running | done | error | budget_halted
      found       INTEGER NOT NULL DEFAULT 0,
      surfaced    INTEGER NOT NULL DEFAULT 0,
      cost_usd    REAL NOT NULL DEFAULT 0,
      note        TEXT
    );

    -- The conversation. Pulse forgets between page loads; this remembers. Same trick as
    -- the loop's memory, applied to chat: state on disk, not in the context window.
    CREATE TABLE IF NOT EXISTS messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      session    TEXT NOT NULL,
      role       TEXT NOT NULL, -- user | assistant
      text       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session, id);

    -- Facts the agent chooses to remember about you (via its 'remember' tool). Injected back
    -- into its context every turn, so it actually learns you over time instead of resetting.
    CREATE TABLE IF NOT EXISTS notes (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      session    TEXT NOT NULL,
      text       TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notes_session ON notes(session, id);

    -- Every model call's token + cost accounting. The budget governor reads this to
    -- enforce ceilings. Money spent is a fact on disk, not a guess.
    CREATE TABLE IF NOT EXISTS spend (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id        INTEGER,
      day           TEXT NOT NULL,  -- YYYY-MM-DD
      model         TEXT NOT NULL,
      input_tokens  INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL,
      cost_usd      REAL NOT NULL,
      at            INTEGER NOT NULL
    );
  `);

  // Migration for existing DBs created before the feed: add 'saved' if missing.
  try {
    db.exec(`ALTER TABLE findings ADD COLUMN saved INTEGER NOT NULL DEFAULT 0`);
  } catch {
    /* column already exists — fine */
  }

  return db;
}
