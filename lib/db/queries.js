import { getDb } from "./index.js";

/**
 * Insert a new candidate session row.
 */
export function createSession({
  id,
  name,
  email,
  tokenHash,
  consentedAt,
  startedAt,
  expiresAt,
  questionId = "first-unique-char",
}) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO sessions (
      id, name, email, token_hash, consented_at, started_at, expires_at, question_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    id,
    name,
    email,
    tokenHash,
    consentedAt,
    startedAt,
    expiresAt,
    questionId
  );
  return findSessionById(id);
}

/**
 * Find a session by normalized lowercase email.
 */
export function findSessionByEmail(email) {
  const db = getDb();
  return db.prepare("SELECT * FROM sessions WHERE email = ?").get(email) ?? null;
}

/**
 * Find a session by SHA-256 token hash.
 */
export function findSessionByTokenHash(tokenHash) {
  const db = getDb();
  return (
    db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(tokenHash) ??
    null
  );
}

/**
 * Find a session by primary UUID.
 */
export function findSessionById(id) {
  const db = getDb();
  return db.prepare("SELECT * FROM sessions WHERE id = ?").get(id) ?? null;
}

/**
 * Atomically finalize a session only if it has not been submitted yet.
 * Returns the updated session row, or null if already submitted or missing.
 */
export function submitSessionAtomic({
  id,
  submittedAt,
  code,
  language = "javascript",
  late,
  testSummary = null,
}) {
  const db = getDb();
  const result = db
    .prepare(
      `
      UPDATE sessions
      SET submitted_at = ?, code = ?, language = ?, late = ?, test_summary = ?
      WHERE id = ? AND submitted_at IS NULL
    `
    )
    .run(submittedAt, code, language, late ? 1 : 0, testSummary, id);

  if (result.changes === 0) {
    return null;
  }
  return findSessionById(id);
}

/**
 * Persist a reviewer score (0-100) for a session. Returns updated row or null.
 */
export function updateSessionScore({ id, score }) {
  const db = getDb();
  const result = db
    .prepare("UPDATE sessions SET score = ? WHERE id = ?")
    .run(score, id);

  if (result.changes === 0) {
    return null;
  }
  return findSessionById(id);
}

/**
 * List all sessions ordered newest first (including code for reviewer history reports).
 */
export function listAllSessions() {
  const db = getDb();
  return db
    .prepare(
      `
      SELECT id, name, email, consented_at, started_at, expires_at,
             submitted_at, code, language, late, score, question_id, test_summary
      FROM sessions
      ORDER BY started_at DESC, id ASC
    `
    )
    .all();
}

/**
 * Atomically check session submission state and insert a batch of validated events.
 * Duplicate (session_id, client_event_id) pairs are ignored idempotently.
 */
export function insertValidatedEvents(sessionId, events) {
  const db = getDb();

  const runBatch = db.transaction((targetSessionId, items) => {
    const session = db
      .prepare("SELECT id, submitted_at FROM sessions WHERE id = ?")
      .get(targetSessionId);

    if (!session) {
      return { status: "not_found", acceptedIds: [] };
    }
    if (session.submitted_at !== null) {
      return { status: "already_submitted", acceptedIds: [] };
    }

    const insertStmt = db.prepare(`
      INSERT OR IGNORE INTO events (
        session_id, client_event_id, seq, type, client_ts, received_at, payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    const acceptedIds = [];
    const insertedEvents = [];
    for (const item of items) {
      const info = insertStmt.run(
        targetSessionId,
        item.clientEventId,
        item.seq,
        item.type,
        item.clientTs,
        item.receivedAt,
        item.payloadJson
      );
      acceptedIds.push(item.clientEventId);
      if (info.changes > 0) {
        insertedEvents.push(item);
      }
    }

    return { status: "ok", acceptedIds, insertedEvents };
  });

  return runBatch(sessionId, events);
}

/**
 * Retrieve ordered telemetry events for a single session.
 */
export function listEventsBySessionId(sessionId) {
  const db = getDb();
  return db
    .prepare(
      `
      SELECT id, session_id, client_event_id, seq, type, client_ts, received_at, payload
      FROM events
      WHERE session_id = ?
      ORDER BY seq ASC, id ASC
    `
    )
    .all(sessionId);
}

/**
 * Retrieve all telemetry events across all sessions ordered by sequence for roster reports.
 */
export function listAllEventsForRoster() {
  const db = getDb();
  return db
    .prepare(
      `
      SELECT id, session_id, client_event_id, seq, type, client_ts, received_at, payload
      FROM events
      ORDER BY session_id ASC, seq ASC, id ASC
    `
    )
    .all();
}

/**
 * Insert or replace custom recruiter coding questions in SQLite.
 */
export function insertCustomQuestions(questions = []) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO custom_questions (
      id, title, difficulty, function_name, prompt, description,
      examples_json, constraints_json, starter_code, test_cases_json, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAll = db.transaction((items) => {
    for (const q of items) {
      stmt.run(
        q.id,
        q.title,
        q.difficulty || "Easy",
        q.functionName,
        q.prompt,
        q.description || q.prompt,
        JSON.stringify(q.examples ?? []),
        JSON.stringify(q.constraints ?? []),
        q.starterCode || "",
        JSON.stringify(q.testCases ?? []),
        q.source || "csv",
        q.createdAt ?? Date.now()
      );
    }
    return items.length;
  });
  return insertAll(questions);
}

/**
 * List all custom recruiter-uploaded coding questions newest first.
 */
export function listCustomQuestions() {
  const db = getDb();
  return db
    .prepare(
      `
      SELECT id, title, difficulty, function_name, prompt, description,
             examples_json, constraints_json, starter_code, test_cases_json,
             source, created_at
      FROM custom_questions
      ORDER BY created_at DESC, id ASC
    `
    )
    .all();
}

/**
 * Delete a custom recruiter-uploaded question by ID. Returns true if deleted.
 */
export function deleteCustomQuestion(id) {
  const db = getDb();
  const res = db.prepare("DELETE FROM custom_questions WHERE id = ?").run(id);
  return res.changes > 0;
}
