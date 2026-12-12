import crypto from "node:crypto";
import {
  createSession,
  deleteCustomQuestion,
  findSessionByEmail,
  findSessionById,
  findSessionByTokenHash,
  insertCustomQuestions,
  insertValidatedEvents,
  listAllEventsForRoster,
  listAllSessions,
  listCustomQuestions,
  listEventsBySessionId,
  submitSessionAtomic,
  updateSessionScore,
} from "../db/queries.js";
import {
  appendSessionLogEntry,
  readSessionLogFile,
  resolveSessionLogPath,
} from "../db/sessionLogs.js";
import {
  analyzeSessionTelemetry,
  buildAllStudentsCsvReport,
  computeSessionDeadlines,
  deriveSessionStatus,
  filterReviewerSessions,
  getDurationSeconds,
  isPastGrace,
} from "./assessment.js";
import { generateSessionToken, hashToken } from "./auth.js";
import {
  QUESTION_BANK,
  getQuestionById,
  mapRowToQuestion,
  pickRandomQuestion,
} from "./questions.js";
import {
  extractTextFromPdfBuffer,
  parseQuestionsFromCsv,
  parseQuestionsFromPdfText,
} from "./questionImport.js";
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
  const extraQuestions = listCustomQuestions().map(mapRowToQuestion);
  const questionData = pickRandomQuestion({ env, extraQuestions });

  try {
    createSession({
      id,
      name,
      email,
      tokenHash,
      consentedAt: now,
      startedAt,
      expiresAt,
      questionId: questionData.id,
    });
    appendSessionLogEntry(id, {
      event: "session_started",
      name,
      email,
      questionId: questionData.id,
      questionTitle: questionData.title,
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
      questionId: questionData.id,
      question: questionData.prompt,
      questionData,
      starterCode: questionData.starterCode,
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
  const extraQuestions = listCustomQuestions().map(mapRowToQuestion);
  const questionData = getQuestionById(session.question_id, extraQuestions);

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
      language: session.language ?? "javascript",
      questionId: questionData.id,
      question: questionData.prompt,
      questionData,
      starterCode: questionData.starterCode,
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
    for (const ev of result.insertedEvents ?? []) {
      appendSessionLogEntry(session.id, {
        event: "telemetry",
        clientEventId: ev.clientEventId,
        seq: ev.seq,
        type: ev.type,
        clientTs: ev.clientTs,
        receivedAt: ev.receivedAt,
        payload: ev.payload,
      });
    }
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
  const serializedSummary = validation.testSummary
    ? JSON.stringify(validation.testSummary)
    : null;
  const updated = submitSessionAtomic({
    id: session.id,
    submittedAt: now,
    code: validation.code,
    language: validation.language,
    late,
    testSummary: serializedSummary,
  });

  if (!updated) {
    return {
      ok: false,
      status: 409,
      code: "ALREADY_SUBMITTED",
      message: "Assessment has already been submitted.",
    };
  }

  appendSessionLogEntry(updated.id, {
    event: "session_submitted",
    submittedAt: updated.submitted_at,
    late: Boolean(updated.late),
    language: validation.language,
    codeLength: validation.code.length,
    testSummary: validation.testSummary,
  });

  return {
    ok: true,
    status: 200,
    data: {
      sessionId: updated.id,
      submittedAt: updated.submitted_at,
      late: Boolean(updated.late),
      language: updated.language ?? validation.language,
      status: deriveSessionStatus(updated, now),
      testSummary: validation.testSummary,
    },
  };
}

function parseStoredTestSummary(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      Number.isInteger(parsed.passedCount) &&
      Number.isInteger(parsed.totalCount)
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * List all sessions for the reviewer roster with status, full summary reports,
 * flagged event counts, assigned question, test pass summary, and submitted code preview.
 */
export function listReviewerSessions(now = Date.now()) {
  const rows = listAllSessions();
  const allEvents = listAllEventsForRoster();
  const extraQuestions = listCustomQuestions().map(mapRowToQuestion);
  const eventsBySession = new Map();

  for (const ev of allEvents) {
    if (!eventsBySession.has(ev.session_id)) {
      eventsBySession.set(ev.session_id, []);
    }
    eventsBySession.get(ev.session_id).push(ev);
  }

  return rows.map((row) => {
    const sessionEvents = eventsBySession.get(row.id) ?? [];
    const { summary, timeline, violationProofs } = analyzeSessionTelemetry(
      row,
      sessionEvents
    );
    const questionData = getQuestionById(row.question_id, extraQuestions);
    return {
      id: row.id,
      name: row.name,
      email: row.email,
      status: deriveSessionStatus(row, now),
      score: row.score,
      flaggedCount: summary.flaggedEventCount,
      startedAt: row.started_at,
      expiresAt: row.expires_at,
      submittedAt: row.submitted_at,
      late: Boolean(row.late),
      code: row.code ?? "",
      language: row.language ?? "javascript",
      question: {
        id: questionData.id,
        title: questionData.title,
        difficulty: questionData.difficulty,
        functionName: questionData.functionName,
        prompt: questionData.prompt,
      },
      testSummary: parseStoredTestSummary(row.test_summary),
      summary,
      eventCount: timeline.length,
      violationProofs,
    };
  });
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
  const { timeline, summary, violationProofs } = analyzeSessionTelemetry(
    session,
    rawEvents
  );
  const extraQuestions = listCustomQuestions().map(mapRowToQuestion);
  const questionData = getQuestionById(session.question_id, extraQuestions);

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
        language: session.language ?? "javascript",
        question: {
          id: questionData.id,
          title: questionData.title,
          difficulty: questionData.difficulty,
          functionName: questionData.functionName,
          prompt: questionData.prompt,
        },
        testSummary: parseStoredTestSummary(session.test_summary),
        logFileName: `${session.id}.jsonl`,
      },
      summary,
      timeline,
      violationProofs,
    },
  };
}

/**
 * Retrieve the isolated per-session JSONL log contents for reviewer inspection or download.
 */
export function getReviewerSessionLog(id) {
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

  let content = readSessionLogFile(id);
  if (!content) {
    const rawEvents = listEventsBySessionId(id);
    const lines = [
      JSON.stringify({
        recordedAt: session.started_at,
        sessionId: session.id,
        event: "session_started",
        name: session.name,
        email: session.email,
        startedAt: session.started_at,
        expiresAt: session.expires_at,
      }),
      ...rawEvents.map((ev) => {
        let parsedPayload = ev.payload;
        try {
          parsedPayload = JSON.parse(ev.payload);
        } catch {
          // preserve raw string if corrupt
        }
        return JSON.stringify({
          recordedAt: ev.received_at,
          sessionId: session.id,
          event: "telemetry",
          clientEventId: ev.client_event_id,
          seq: ev.seq,
          type: ev.type,
          clientTs: ev.client_ts,
          receivedAt: ev.received_at,
          payload: parsedPayload,
        });
      }),
    ];
    if (session.submitted_at !== null) {
      lines.push(
        JSON.stringify({
          recordedAt: session.submitted_at,
          sessionId: session.id,
          event: "session_submitted",
          submittedAt: session.submitted_at,
          late: Boolean(session.late),
          codeLength: session.code.length,
        })
      );
    }
    content = lines.join("\n") + "\n";
  }

  return {
    ok: true,
    status: 200,
    data: {
      sessionId: session.id,
      fileName: `session-${session.id}.jsonl`,
      logPath: resolveSessionLogPath(session.id),
      content,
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

  appendSessionLogEntry(updated.id, {
    event: "score_updated",
    score: updated.score,
  });

  return {
    ok: true,
    status: 200,
    data: {
      id: updated.id,
      score: updated.score,
    },
  };
}

/**
 * Generate a downloadable CSV report across student attempts (supports optional filters).
 */
export function exportAllStudentsCsvReport(now = Date.now(), filters = {}) {
  const sessions = filterReviewerSessions(listReviewerSessions(now), filters);
  return {
    fileName: "testx-all-candidates-report.csv",
    csv: buildAllStudentsCsvReport(sessions),
  };
}

/**
 * Export all matching candidate reports at once in CSV or full JSON audit format using active filters.
 */
export function exportFilteredStudentReports({
  now = Date.now(),
  filters = {},
  format = "csv",
} = {}) {
  const matched = filterReviewerSessions(listReviewerSessions(now), filters);
  const hasFilter = Object.values(filters).some(
    (v) => typeof v === "string" && v.trim() !== "" && v.trim() !== "all"
  );

  if (format === "json") {
    const reports = matched
      .map((s) => getReviewerSessionDetail(s.id, now))
      .filter((r) => r.ok)
      .map((r) => r.data);
    return {
      fileName: hasFilter
        ? "testx-filtered-audit-reports.json"
        : "testx-all-audit-reports.json",
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify(
        {
          exportedAt: new Date(now).toISOString(),
          totalMatched: reports.length,
          filters,
          reports,
        },
        null,
        2
      ),
    };
  }

  return {
    fileName: hasFilter
      ? "testx-filtered-candidates-report.csv"
      : "testx-all-candidates-report.csv",
    contentType: "text/csv; charset=utf-8",
    body: buildAllStudentsCsvReport(matched),
  };
}

/**
 * List built-in and custom uploaded coding questions for the reviewer question bank UI.
 */
export function listRecruiterQuestionBank() {
  const custom = listCustomQuestions().map(mapRowToQuestion);
  return {
    builtInCount: QUESTION_BANK.length,
    customQuestions: custom,
  };
}

/**
 * Parse and persist recruiter-uploaded CSV or PDF questions into SQLite.
 */
export function importRecruiterQuestions({
  fileName = "",
  mimeType = "",
  buffer = null,
  format = "",
  content = "",
} = {}) {
  const lowerName = String(fileName).toLowerCase();
  const isPdf =
    format === "pdf" ||
    lowerName.endsWith(".pdf") ||
    String(mimeType).toLowerCase().includes("pdf");

  let parsed;
  if (isPdf) {
    const buf = Buffer.isBuffer(buffer)
      ? buffer
      : Buffer.from(String(content ?? ""), "utf8");
    const extracted = extractTextFromPdfBuffer(buf);
    if (!extracted.ok) {
      return {
        ok: false,
        status: 400,
        code: "INVALID_PDF",
        message: extracted.error,
      };
    }
    parsed = parseQuestionsFromPdfText(extracted.text);
  } else {
    const csvText = Buffer.isBuffer(buffer)
      ? buffer.toString("utf8")
      : String(content ?? "");
    parsed = parseQuestionsFromCsv(csvText);
  }

  if (!parsed.ok) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_QUESTIONS",
      message: parsed.error,
    };
  }

  insertCustomQuestions(parsed.questions);
  return {
    ok: true,
    status: 201,
    data: {
      importedCount: parsed.questions.length,
      questions: parsed.questions,
    },
  };
}

/**
 * Remove a custom uploaded question by ID from SQLite.
 */
export function removeRecruiterQuestion(id) {
  if (typeof id !== "string" || !id.startsWith("custom-")) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Custom question not found.",
    };
  }
  const removed = deleteCustomQuestion(id);
  if (!removed) {
    return {
      ok: false,
      status: 404,
      code: "NOT_FOUND",
      message: "Custom question not found.",
    };
  }
  return {
    ok: true,
    status: 200,
    data: { deletedId: id },
  };
}
