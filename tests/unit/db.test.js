import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { closeDb, getDb } from "@/lib/db/index.js";
import {
  createSession,
  findSessionByEmail,
  insertValidatedEvents,
  listEventsBySessionId,
  submitSessionAtomic,
} from "@/lib/db/queries.js";

const tempDirs = [];

function createTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proctor-db-test-"));
  tempDirs.push(dir);
  return path.join(dir, "nested", "test.db");
}

afterEach(() => {
  closeDb();
  delete process.env.DATABASE_PATH;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("SQLite database layer", () => {
  it("UC-01: lazily opens database on first use, creates parent folders, and enables WAL + foreign keys", () => {
    const dbPath = createTempDbPath();
    process.env.DATABASE_PATH = dbPath;

    expect(fs.existsSync(path.dirname(dbPath))).toBe(false);

    const db = getDb();
    expect(fs.existsSync(dbPath)).toBe(true);

    const fk = db.pragma("foreign_keys", { simple: true });
    const journal = db.pragma("journal_mode", { simple: true });
    expect(fk).toBe(1);
    expect(journal).toBe("wal");

    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sessions', 'events')"
      )
      .all()
      .map((r) => r.name);
    expect(tables.sort()).toEqual(["events", "sessions"]);
  });

  it("UC-05: enforces unique emails, atomic submission, and idempotent event insertion", () => {
    process.env.DATABASE_PATH = createTempDbPath();

    const session = createSession({
      id: "11111111-1111-4111-8111-111111111111",
      name: "Alice",
      email: "alice@example.com",
      tokenHash: "hash-1",
      consentedAt: 1000,
      startedAt: 1000,
      expiresAt: 901000,
    });

    expect(session.email).toBe("alice@example.com");
    expect(findSessionByEmail("alice@example.com")?.id).toBe(session.id);

    expect(() =>
      createSession({
        id: "22222222-2222-4222-8222-222222222222",
        name: "Alice 2",
        email: "alice@example.com",
        tokenHash: "hash-2",
        consentedAt: 2000,
        startedAt: 2000,
        expiresAt: 902000,
      })
    ).toThrow();

    const batch1 = insertValidatedEvents(session.id, [
      {
        clientEventId: "evt-1",
        seq: 1,
        type: "integrity_blur",
        clientTs: 1500,
        receivedAt: 1600,
        payloadJson: JSON.stringify({ source: "visibility" }),
      },
    ]);
    expect(batch1.status).toBe("ok");
    expect(batch1.acceptedIds).toEqual(["evt-1"]);
    expect(batch1.insertedEvents).toHaveLength(1);

    // Duplicate clientEventId is idempotently accepted without creating a second row.
    const batchDup = insertValidatedEvents(session.id, [
      {
        clientEventId: "evt-1",
        seq: 1,
        type: "integrity_blur",
        clientTs: 1500,
        receivedAt: 1700,
        payloadJson: JSON.stringify({ source: "visibility" }),
      },
    ]);
    expect(batchDup).toEqual({
      status: "ok",
      acceptedIds: ["evt-1"],
      insertedEvents: [],
    });
    expect(listEventsBySessionId(session.id)).toHaveLength(1);

    const firstSubmit = submitSessionAtomic({
      id: session.id,
      submittedAt: 5000,
      code: "function firstUniqueChar() { return null; }",
      late: false,
    });
    expect(firstSubmit?.submitted_at).toBe(5000);

    const secondSubmit = submitSessionAtomic({
      id: session.id,
      submittedAt: 6000,
      code: "overwrite attempt",
      late: true,
    });
    expect(secondSubmit).toBeNull();
  });

  it("UC-02: enforces foreign key constraint on events", () => {
    process.env.DATABASE_PATH = createTempDbPath();
    const db = getDb();

    expect(() =>
      db
        .prepare(
          `INSERT INTO events (session_id, client_event_id, seq, type, client_ts, received_at, payload)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run("missing-session", "e1", 1, "integrity_blur", 1000, 1000, "{}")
    ).toThrow();
  });

  it("UC-01: safely migrates legacy sessions tables missing question_id and test_summary", () => {
    const dbPath = createTempDbPath();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const legacy = new Database(dbPath);
    legacy.exec(`
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        consented_at INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        submitted_at INTEGER,
        code TEXT NOT NULL DEFAULT '',
        late INTEGER NOT NULL DEFAULT 0,
        score INTEGER
      );
    `);
    legacy
      .prepare(
        "INSERT INTO sessions (id, name, email, token_hash, consented_at, started_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run("legacy-1", "Legacy User", "legacy@example.com", "h1", 100, 100, 900);
    legacy.close();

    process.env.DATABASE_PATH = dbPath;
    const migratedDb = getDb();
    const cols = migratedDb
      .prepare("PRAGMA table_info(sessions)")
      .all()
      .map((c) => c.name);
    expect(cols).toContain("question_id");
    expect(cols).toContain("test_summary");
    const row = findSessionByEmail("legacy@example.com");
    expect(row?.question_id).toBe("first-unique-char");
  });
});
