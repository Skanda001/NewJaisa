const PREFIX = "proctor";
const ACTIVE_SESSION_KEY = `${PREFIX}:activeSession`;
const LAST_COMPLETED_KEY = `${PREFIX}:lastCompleted`;

function sessionKey(sessionId, suffix) {
  return `${PREFIX}:session:${sessionId}:${suffix}`;
}

function defaultStorage() {
  if (typeof window !== "undefined" && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

function readJson(storage, key) {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(storage, key, value) {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getActiveSession(storage = defaultStorage()) {
  return readJson(storage, ACTIVE_SESSION_KEY);
}

export function setActiveSession(session, storage = defaultStorage()) {
  writeJson(storage, ACTIVE_SESSION_KEY, session);
}

export function clearActiveSession(storage = defaultStorage()) {
  if (!storage) {
    return;
  }
  storage.removeItem(ACTIVE_SESSION_KEY);
}

export function getDraftCode(sessionId, storage = defaultStorage()) {
  if (!storage || !sessionId) {
    return null;
  }
  return storage.getItem(sessionKey(sessionId, "draft"));
}

export function setDraftCode(sessionId, code, storage = defaultStorage()) {
  if (!storage || !sessionId) {
    return;
  }
  try {
    storage.setItem(sessionKey(sessionId, "draft"), code);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getDraftLanguage(sessionId, storage = defaultStorage()) {
  if (!storage || !sessionId) {
    return "javascript";
  }
  return storage.getItem(sessionKey(sessionId, "lang")) || "javascript";
}

export function setDraftLanguage(
  sessionId,
  language,
  storage = defaultStorage()
) {
  if (!storage || !sessionId) {
    return;
  }
  try {
    storage.setItem(sessionKey(sessionId, "lang"), language);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getDraftByLanguage(
  sessionId,
  language,
  storage = defaultStorage()
) {
  if (!storage || !sessionId || !language) {
    return null;
  }
  return storage.getItem(sessionKey(sessionId, `draft:${language}`));
}

export function setDraftByLanguage(
  sessionId,
  language,
  code,
  storage = defaultStorage()
) {
  if (!storage || !sessionId || !language) {
    return;
  }
  try {
    storage.setItem(sessionKey(sessionId, `draft:${language}`), code);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function getNextSeq(sessionId, storage = defaultStorage()) {
  if (!storage || !sessionId) {
    return 1;
  }
  const current = Number(storage.getItem(sessionKey(sessionId, "seq")) ?? "0");
  const next = Number.isFinite(current) && current >= 0 ? current + 1 : 1;
  storage.setItem(sessionKey(sessionId, "seq"), String(next));
  return next;
}

export function getEventQueue(sessionId, storage = defaultStorage()) {
  if (!sessionId) {
    return [];
  }
  const items = readJson(storage, sessionKey(sessionId, "queue"));
  return Array.isArray(items) ? items : [];
}

export function setEventQueue(sessionId, queue, storage = defaultStorage()) {
  if (!sessionId) {
    return;
  }
  writeJson(storage, sessionKey(sessionId, "queue"), queue);
}

export function getAwayState(sessionId, storage = defaultStorage()) {
  if (!sessionId) {
    return { isAway: false, leavingTime: null };
  }
  const saved = readJson(storage, sessionKey(sessionId, "away"));
  if (!saved || typeof saved !== "object") {
    return { isAway: false, leavingTime: null };
  }
  return {
    isAway: Boolean(saved.isAway),
    leavingTime:
      typeof saved.leavingTime === "number" && Number.isFinite(saved.leavingTime)
        ? saved.leavingTime
        : null,
  };
}

export function setAwayState(sessionId, state, storage = defaultStorage()) {
  if (!sessionId) {
    return;
  }
  writeJson(storage, sessionKey(sessionId, "away"), {
    isAway: Boolean(state?.isAway),
    leavingTime:
      typeof state?.leavingTime === "number" &&
      Number.isFinite(state.leavingTime)
        ? state.leavingTime
        : null,
  });
}

export function getPendingSubmission(sessionId, storage = defaultStorage()) {
  if (!sessionId) {
    return null;
  }
  return readJson(storage, sessionKey(sessionId, "pendingSubmit"));
}

export function setPendingSubmission(
  sessionId,
  pending,
  storage = defaultStorage()
) {
  if (!sessionId) {
    return;
  }
  writeJson(storage, sessionKey(sessionId, "pendingSubmit"), pending);
}

export function clearPendingSubmission(sessionId, storage = defaultStorage()) {
  if (!storage || !sessionId) {
    return;
  }
  storage.removeItem(sessionKey(sessionId, "pendingSubmit"));
}

export function getLastCompleted(storage = defaultStorage()) {
  return readJson(storage, LAST_COMPLETED_KEY);
}

export function setLastCompleted(receipt, storage = defaultStorage()) {
  writeJson(storage, LAST_COMPLETED_KEY, receipt);
}

export function clearLastCompleted(storage = defaultStorage()) {
  if (!storage) {
    return;
  }
  storage.removeItem(LAST_COMPLETED_KEY);
}

/**
 * Clear active session token, draft, sequence counter, event queue, away state,
 * and pending submission for a session.
 */
export function clearSessionStorage(sessionId, storage = defaultStorage()) {
  if (!storage) {
    return;
  }
  storage.removeItem(ACTIVE_SESSION_KEY);
  if (sessionId) {
    for (const suffix of [
      "draft",
      "lang",
      "draft:javascript",
      "draft:python",
      "draft:java",
      "draft:cpp",
      "seq",
      "queue",
      "away",
      "pendingSubmit",
    ]) {
      storage.removeItem(sessionKey(sessionId, suffix));
    }
  }
}

/**
 * Return true if localStorage currently holds an active token or pending submission.
 */
export function hasActiveOrPendingSession(storage = defaultStorage()) {
  const active = getActiveSession(storage);
  if (active && active.token && active.sessionId) {
    return true;
  }
  if (storage && typeof storage.length === "number" && typeof storage.key === "function") {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (typeof k === "string" && k.endsWith(":pendingSubmit")) {
        return true;
      }
    }
  }
  return false;
}
