import crypto from "node:crypto";
import {
  createSession,
  findSessionByEmail,
  findSessionById,
  findSessionByTokenHash,
  insertValidatedEvents,
  listAllFlagCandidateEvents,
  listAllSessions,
  listEventsBySessionId,
  submitSessionAtomic,
  updateSessionScore,
} from "../db/queries.js";
import {
  analyzeSessionTelemetry,
  computeSessionDeadlines,
  countFlaggedEventsBySession,
  deriveSessionStatus,
  getDurationSeconds,
  isPastGrace,
} from "./assessment.js";
import { generateSessionToken, hashToken } from "./auth.js";
import { ASSESSMENT_QUESTION, STARTER_CODE } from "./constants.js";
import {
  isValidUuid,
  validateCodeSubmission,
  validateEventsBatchBody,
  validateOnboardingInput,
  validateScoreInput,
  validateTelemetryEvent,
} from "./validation.js";

/**
 * Start a new candidate session. Enforces one attempt per normalized email.
 */
export function startCandidateSession(input, now = Date.now(), env = process.env) {
  const validation = validateOnboardingInput(input);
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      message: "Please provide a valid name, email, and monitoring consent.",
      details: validation.errors,
    };
  }

  const { name, email } = validation.data;
  const existing = findSessionByEmail(email);
  if (existing) {
    return {
      ok: false,
      status: 409,
      code: "DUPLICATE_EMAIL",
      message: "An assessment session has already been started for this email.",
    };
  }

  const durationSeconds = getDurationSeconds(env);
  const { startedAt, expiresAt } = computeSessionDeadlines(now, durationSeconds);
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const id = crypto.randomUUID();

  try {
    createSession({
      id,
      name,
      email,
      tokenHash,
      consentedAt: now,
      startedAt,
      expiresAt,
    });
  } catch (err) {
    if (
      typeof err?.code === "string" &&
      err.code.startsWith("SQLITE_CONSTRAINT")
    ) {
      return {
        ok: false,
        status: 409,
        code: "DUPLICATE_EMAIL",
        message: "An assessment session has already been started for this email.",
      };
    }
    throw err;
  }

  return {
    ok: true,
    status: 201,
    data: {
      sessionId: id,
      token,
      startedAt,
      expiresAt,
      serverNow: now,
      question: ASSESSMENT_QUESTION,
      starterCode: STARTER_CODE,
    },
  };
}

/**
 * Authenticate a candidate bearer token and return the session row or error result.
 */
export function authenticateCandidateToken(token) {
  if (!token) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Missing or invalid authorization token.",
    };
  }
  const session = findSessionByTokenHash(hashToken(token));
  if (!session) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Session token is invalid or unknown.",
    };
  }
  return { ok: true, session };
}

/**
 * Return restore state for the authenticated candidate session.
 */
export function getCandidateSessionState(token, now = Date.now()) {
  const auth = authenticateCandidateToken(token);
  if (!auth.ok) {
    return auth;
  }

  const { session } = auth;
  const status = deriveSessionStatus(session, now);

  return {
    ok: true,
    status: 200,
    data: {
      sessionId: session.id,
      name: session.name,
      email: session.email,
      startedAt: session.started_at,
      expiresAt: session.expires_at,
      serverNow: now,
      submittedAt: session.submitted_at,
      late: Boolean(session.late),
      status,
      question: ASSESSMENT_QUESTION,
    },
  };
}

/**
 * Validate and store a batch of telemetry events for an active candidate session.
 */
export function recordCandidateEvents(token, body, now = Date.now()) {
  const auth = authenticateCandidateToken(token);
  if (!auth.ok) {
    return auth;
  }

  const { session } = auth;
  if (session.submitted_at !== null) {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_SUBMITTED",
      message: "Assessment has already been submitted.",
    };
  }

  const batchValidation = validateEventsBatchBody(body);
  if (!batchValidation.valid) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_BATCH",
      message: batchValidation.error,
    };
  }

  const validEvents = [];
  const rejected = [];

  for (let i = 0; i < batchValidation.events.length; i++) {
    const raw = batchValidation.events[i];
    const check = validateTelemetryEvent(raw);
    if (!check.valid) {
      rejected.push({
        clientEventId:
          typeof raw?.clientEventId === "string" ? raw.clientEventId : null,
        reason: check.reason,
      });
      continue;
    }
    validEvents.push({
      ...check.event,
      receivedAt: now,
    });
  }

  let accepted = [];
  if (validEvents.length > 0) {
    const result = insertValidatedEvents(session.id, validEvents);
    if (result.status === "already_submitted") {
      return {
        ok: false,
        status: 409,
        code: "ALREADY_SUBMITTED",
        message: "Assessment has already been submitted.",
      };
    }
    accepted = result.acceptedIds;
  }

  return {
    ok: true,
    status: 200,
    data: {
      accepted,
      rejected,
      serverNow: now,
    },
  };
}

/**
 * Atomically finalize a candidate submission.
 */
export function submitCandidateAssessment(token, body, now = Date.now()) {
  const auth = authenticateCandidateToken(token);
  if (!auth.ok) {
    return auth;
  }

  const validation = validateCodeSubmission(body);
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      message: validation.error,
    };
  }

  const { session } = auth;
  if (session.submitted_at !== null) {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_SUBMITTED",
      message: "Assessment has already been submitted.",
    };
  }

  const late = isPastGrace(session.expires_at, now);
  const updated = submitSessionAtomic({
    id: session.id,
    submittedAt: now,
    code: validation.code,
    late,
  });

  if (!updated) {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_SUBMITTED",
      message: "Assessment has already been submitted.",
    };
  }

  return {
    ok: true,
    status: 200,
    data: {
      sessionId: updated.id,
      submittedAt: updated.submitted_at,
      late: Boolean(updated.late),
      status: deriveSessionStatus(updated, now),
    },
  };
}

/**
 * List all sessions for the reviewer roster with status and flagged event counts.
 */
export function listReviewerSessions(now = Date.now()) {
  const rows = listAllSessions();
  const flagRows = listAllFlagCandidateEvents();
  const flaggedBySession = countFlaggedEventsBySession(flagRows);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    status: deriveSessionStatus(row, now),
    score: row.score,
    flaggedCount: flaggedBySession.get(row.id) ?? 0,
    startedAt: row.started_at,
    expiresAt: row.expires_at,
    submittedAt: row.submitted_at,
    late: Boolean(row.late),
  }));
}

/**
 * Retrieve a single session and its analyzed telemetry timeline for reviewer audit.
 */
export function getReviewerSessionDetail(id, now = Date.now()) {
  if (!isValidUuid(id)) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Session not found.",
    };
  }

  const session = findSessionById(id);
  if (!session) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Session not found.",
    };
  }

  const rawEvents = listEventsBySessionId(id);
  const { timeline, summary } = analyzeSessionTelemetry(session, rawEvents);

  return {
    ok: true,
    status: 200,
    data: {
      session: {
        id: session.id,
        name: session.name,
        email: session.email,
        status: deriveSessionStatus(session, now),
        score: session.score,
        consentedAt: session.consented_at,
        startedAt: session.started_at,
        expiresAt: session.expires_at,
        submittedAt: session.submitted_at,
        late: Boolean(session.late),
        code: session.code,
      },
      summary,
      timeline,
    },
  };
}

/**
 * Update a session's numeric reviewer score (0-100).
 */
export function setReviewerSessionScore(id, body) {
  if (!isValidUuid(id)) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Session not found.",
    };
  }

  const validation = validateScoreInput(body);
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      code: "VALIDATION_ERROR",
      message: validation.error,
    };
  }

  const updated = updateSessionScore({ id, score: validation.score });
  if (!updated) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Session not found.",
    };
  }

  return {
    ok: true,
    status: 200,
    data: {
      id: updated.id,
      score: updated.score,
    },
  };
}
