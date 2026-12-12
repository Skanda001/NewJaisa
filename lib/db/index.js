import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const DEFAULT_DB_PATH = "./data/assessment.db";

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    token_hash TEXT NOT NULL UNIQUE,
    consented_at INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    submitted_at INTEGER,
    code TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'javascript',
    late INTEGER NOT NULL DEFAULT 0,
    score INTEGER,
    question_id TEXT NOT NULL DEFAULT 'first-unique-char',
    test_summary TEXT
  );

  CREATE TABLE IF NOT EXISTS custom_questions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    difficulty TEXT NOT NULL DEFAULT 'Easy',
    function_name TEXT NOT NULL,
    prompt TEXT NOT NULL,
    description TEXT NOT NULL,
    examples_json TEXT NOT NULL,
    constraints_json TEXT NOT NULL,
    starter_code TEXT NOT NULL,
    test_cases_json TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'csv',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    client_event_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    type TEXT NOT NULL,
    client_ts INTEGER NOT NULL,
    received_at INTEGER NOT NULL,
    payload TEXT NOT NULL,
    UNIQUE(session_id, client_event_id)
  );

  CREATE INDEX IF NOT EXISTS idx_events_session_seq
    ON events(session_id, seq, id);
`;

function getGlobalState() {
  if (!globalThis.__proctoredDbState) {
    globalThis.__proctoredDbState = { db: null, dbPath: null };
  }
  return globalThis.__proctoredDbState;
}

/**
 * Resolve the target SQLite database path from an override or environment.
 */
export function resolveDbPath(overridePath) {
  const raw = overridePath ?? process.env.DATABASE_PATH ?? DEFAULT_DB_PATH;
  if (raw === ":memory:") {
    return ":memory:";
  }
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), raw);
}

/**
 * Lazily open the SQLite connection on first use, creating directories and schema.
 */
export function getDb(overridePath) {
  const targetPath = resolveDbPath(overridePath);
  const state = getGlobalState();

  if (state.db && state.dbPath === targetPath && state.db.open) {
    return state.db;
  }

  if (state.db && state.db.open) {
    state.db.close();
  }

  if (targetPath !== ":memory:") {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }

  const db = new Database(targetPath);
  if (targetPath !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA_SQL);

  // Safe idempotent migrations for pre-existing databases.
  const cols = new Set(
    db
      .prepare("PRAGMA table_info(sessions)")
      .all()
      .map((col) => col.name)
  );
  if (!cols.has("question_id")) {
    db.exec(
      "ALTER TABLE sessions ADD COLUMN question_id TEXT NOT NULL DEFAULT 'first-unique-char'"
    );
  }
  if (!cols.has("test_summary")) {
    db.exec("ALTER TABLE sessions ADD COLUMN test_summary TEXT");
  }
  if (!cols.has("language")) {
    db.exec(
      "ALTER TABLE sessions ADD COLUMN language TEXT NOT NULL DEFAULT 'javascript'"
    );
  }

  state.db = db;
  state.dbPath = targetPath;
  return db;
}

/**
 * Close the active SQLite connection, primarily for test cleanup.
 */
export function closeDb() {
  const state = getGlobalState();
  if (state.db && state.db.open) {
    state.db.close();
  }
  state.db = null;
  state.dbPath = null;
}
