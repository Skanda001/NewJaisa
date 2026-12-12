import fs from "node:fs";
import path from "node:path";
import { resolveDbPath } from "./index.js";

/**
 * Resolve the isolated per-session JSONL log path for a given session ID.
 * Uses a dedicated *-logs folder next to the active SQLite database so each
 * database and each session keeps its own separate log file on disk.
 */
export function resolveSessionLogPath(sessionId, overrideDbPath) {
  const dbPath = resolveDbPath(overrideDbPath);
  if (dbPath === ":memory:") {
    return null;
  }
  const dir = path.dirname(dbPath);
  const dbBase = path.basename(dbPath, path.extname(dbPath)) || "assessment";
  return path.join(/*turbopackIgnore: true*/ dir, `${dbBase}-logs`, `${sessionId}.jsonl`);
}

/**
 * Append a structured JSON line to a session's isolated log file.
 */
export function appendSessionLogEntry(sessionId, entry) {
  const logPath = resolveSessionLogPath(sessionId);
  if (!logPath) {
    return null;
  }
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  const line = JSON.stringify({
    recordedAt: Date.now(),
    sessionId,
    ...entry,
  });
  fs.appendFileSync(logPath, `${line}\n`, "utf8");
  return logPath;
}

/**
 * Read a session's isolated JSONL log file from disk, or return null if absent.
 */
export function readSessionLogFile(sessionId) {
  const logPath = resolveSessionLogPath(sessionId);
  if (!logPath || !fs.existsSync(/*turbopackIgnore: true*/ logPath)) {
    return null;
  }
  return fs.readFileSync(/*turbopackIgnore: true*/ logPath, "utf8");
}
