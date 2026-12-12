import {
  DEFAULT_DURATION_SECONDS,
  EVENT_TYPES,
  GRACE_PERIOD_MS,
  LARGE_PASTE_THRESHOLD,
  TAB_SWITCH_FLAG_THRESHOLD,
} from "./constants.js";

/**
 * Parse the configured assessment duration (in seconds), falling back to 900s.
 */
export function getDurationSeconds(env = process.env) {
  const raw = env?.ASSESSMENT_DURATION_SECONDS;
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_DURATION_SECONDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_DURATION_SECONDS;
  }
  return Math.floor(parsed);
}

/**
 * Compute authoritative start and expiration timestamps in epoch ms.
 */
export function computeSessionDeadlines(startedAt, durationSeconds) {
  return {
    startedAt,
    expiresAt: startedAt + durationSeconds * 1000,
  };
}

/**
 * Return true strictly after expiresAt + grace period.
 */
export function isPastGrace(expiresAt, now, graceMs = GRACE_PERIOD_MS) {
  return now > expiresAt + graceMs;
}

/**
 * Derive candidate session status from stored timestamps and current server time.
 */
export function deriveSessionStatus(session, now, graceMs = GRACE_PERIOD_MS) {
  if (session.submitted_at !== null && session.submitted_at !== undefined) {
    return "Submitted";
  }
  if (isPastGrace(session.expires_at, now, graceMs)) {
    return "Expired";
  }
  return "In-Progress";
}

/**
 * Format elapsed time since session start as "+mm:ss", or null if timestamps are invalid.
 */
export function formatRelativeOffset(clientTs, startedAt) {
  if (!Number.isFinite(clientTs) || !Number.isFinite(startedAt)) {
    return null;
  }
  const diffSeconds = Math.max(0, Math.floor((clientTs - startedAt) / 1000));
  const minutes = Math.floor(diffSeconds / 60);
  const seconds = diffSeconds % 60;
  return `+${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

const VIOLATION_REASON_LABELS = {
  tab_switch: "Tab / Window Switch",
  tab_return: "Returned From Tab Switch",
  large_paste: "Large Paste / Drop (>100 chars)",
  large_copy: "Large Copy / Cut (>100 chars)",
  background_noise: "Background Noise Detected",
  mic_disabled: "Microphone Disabled / Muted",
  fullscreen_exit: "Exited Fullscreen",
  camera_blocked: "Camera Lens Blocked / Dark",
  camera_unavailable: "Camera Stream Unavailable",
  mobile_phone: "Mobile Phone Detected",
  multiple_faces: "Multiple Faces Detected",
  face_absent: "No Face Visible in Camera",
  external_device: "External Device / Display",
};

const MOBILE_SUBTYPES = new Set([
  "phone_screen_glare",
  "mobile_phone_detected",
  "mobile_phone_device",
  "camera_device_object",
]);

function parsePayloadSafely(rawPayload) {
  if (typeof rawPayload !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(rawPayload);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function isValidStoredPayloadForType(type, parsed) {
  if (!parsed) {
    return false;
  }
  if (type === "integrity_blur" || type === "integrity_focus") {
    return true;
  }
  if (type === "clipboard_paste" || type === "clipboard_copy") {
    return Number.isInteger(parsed.length) && parsed.length >= 0;
  }
  if (type === "background_noise") {
    return (
      typeof parsed.level === "number" &&
      Number.isFinite(parsed.level) &&
      parsed.level >= 0
    );
  }
  if (type === "mic_disabled" || type === "fullscreen_exit") {
    return typeof parsed.detail === "string";
  }
  if (type === "external_device") {
    return (
      typeof parsed.subtype === "string" &&
      typeof parsed.detail === "string"
    );
  }
  if (type === "face_violation") {
    return (
      typeof parsed.subtype === "string" &&
      typeof parsed.detail === "string"
    );
  }
  if (type === "snapshot") {
    return (
      typeof parsed.dataUrl === "string" &&
      parsed.dataUrl.startsWith("data:image/jpeg;base64,")
    );
  }
  return false;
}

/**
 * Analyze stored telemetry rows into a safe timeline, counts, and integrity flags.
 * Never throws on corrupt JSON, unknown types, missing timestamps, or sequence gaps.
 */
export function analyzeSessionTelemetry(session, rawEvents = []) {
  const sorted = [...rawEvents].sort((a, b) => {
    const seqA = Number.isInteger(a?.seq) ? a.seq : Number.MAX_SAFE_INTEGER;
    const seqB = Number.isInteger(b?.seq) ? b.seq : Number.MAX_SAFE_INTEGER;
    if (seqA !== seqB) {
      return seqA - seqB;
    }
    return (a?.id ?? 0) - (b?.id ?? 0);
  });

  const timeline = [];
  const violationProofs = [];
  let prevSeq = null;
  let openBlurEntry = null;
  let blurCount = 0;
  let largePasteCount = 0;
  let copyCount = 0;
  let largeCopyCount = 0;
  let noiseCount = 0;
  let micIssueCount = 0;
  let fullscreenExitCount = 0;
  let cameraIssueCount = 0;
  let externalDeviceCount = 0;
  let mobileCount = 0;
  let faceIssueCount = 0;

  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i];
    const seq = Number.isInteger(row?.seq) ? row.seq : null;

    if (seq !== null && prevSeq !== null && seq > prevSeq + 1) {
      timeline.push({
        kind: "missing",
        id: `missing-${prevSeq + 1}-${seq - 1}`,
        fromSeq: prevSeq + 1,
        toSeq: seq - 1,
        count: seq - prevSeq - 1,
        label: "Missing events",
        flagged: false,
      });
    }
    if (seq !== null) {
      prevSeq = seq;
    }

    const validType =
      typeof row?.type === "string" && EVENT_TYPES.includes(row.type);
    const validTs =
      typeof row?.client_ts === "number" && Number.isFinite(row.client_ts);
    const parsedPayload = parsePayloadSafely(row?.payload);
    const validPayload =
      validType && isValidStoredPayloadForType(row.type, parsedPayload);

    if (!validType || !validTs || !validPayload) {
      timeline.push({
        kind: "unreadable",
        id: row?.id ?? row?.client_event_id ?? `unreadable-${i}`,
        seq,
        clientTs: validTs ? row.client_ts : null,
        offset: validTs
          ? formatRelativeOffset(row.client_ts, session.started_at)
          : null,
        rawType: typeof row?.type === "string" ? row.type : "unknown",
        label: "Unreadable event",
        flagged: false,
      });
      continue;
    }

    const offset = formatRelativeOffset(row.client_ts, session.started_at);

    if (row.type === "integrity_blur") {
      if (openBlurEntry) {
        openBlurEntry.noReturnRecorded = true;
      }
      blurCount += 1;
      const entry = {
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        source:
          typeof parsedPayload.source === "string"
            ? parsedPayload.source
            : "window",
        flagged: true,
        noReturnRecorded: false,
      };
      openBlurEntry = entry;
      timeline.push(entry);
      continue;
    }

    if (row.type === "integrity_focus") {
      openBlurEntry = null;
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        source:
          typeof parsedPayload.source === "string"
            ? parsedPayload.source
            : "window",
        flagged: false,
      });
      continue;
    }

    if (row.type === "clipboard_paste") {
      const length = parsedPayload.length;
      const isLarge = length > LARGE_PASTE_THRESHOLD;
      if (isLarge) {
        largePasteCount += 1;
      }
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        source: parsedPayload.source === "drop" ? "drop" : "paste",
        length,
        flagged: isLarge,
      });
      continue;
    }

    if (row.type === "clipboard_copy") {
      const length = parsedPayload.length;
      const isLarge = length > LARGE_PASTE_THRESHOLD;
      copyCount += 1;
      if (isLarge) {
        largeCopyCount += 1;
      }
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        source: parsedPayload.source === "cut" ? "cut" : "copy",
        length,
        flagged: isLarge,
      });
      continue;
    }

    if (row.type === "background_noise") {
      noiseCount += 1;
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        level: Math.round(parsedPayload.level),
        peakDb:
          typeof parsedPayload.peakDb === "number"
            ? Math.round(parsedPayload.peakDb)
            : null,
        durationMs:
          typeof parsedPayload.durationMs === "number"
            ? Math.round(parsedPayload.durationMs)
            : null,
        flagged: true,
      });
      continue;
    }

    if (row.type === "mic_disabled") {
      micIssueCount += 1;
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        reason:
          typeof parsedPayload.reason === "string"
            ? parsedPayload.reason
            : "mic_disabled",
        detail: parsedPayload.detail,
        flagged: true,
      });
      continue;
    }

    if (row.type === "fullscreen_exit") {
      fullscreenExitCount += 1;
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        reason:
          typeof parsedPayload.reason === "string"
            ? parsedPayload.reason
            : "exited_fullscreen",
        detail: parsedPayload.detail,
        flagged: true,
      });
      continue;
    }

    if (row.type === "face_violation") {
      faceIssueCount += 1;
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        subtype: parsedPayload.subtype,
        label:
          typeof parsedPayload.label === "string"
            ? parsedPayload.label
            : "Face Monitoring Alert",
        detail: parsedPayload.detail,
        count:
          typeof parsedPayload.count === "number" ? parsedPayload.count : null,
        flagged: true,
      });
      continue;
    }

    if (row.type === "external_device") {
      externalDeviceCount += 1;
      if (MOBILE_SUBTYPES.has(parsedPayload.subtype)) {
        mobileCount += 1;
      }
      timeline.push({
        kind: "event",
        id: row.id ?? row.client_event_id ?? `event-${i}`,
        seq,
        type: row.type,
        clientTs: row.client_ts,
        receivedAt: row.received_at ?? null,
        offset,
        subtype: parsedPayload.subtype,
        label:
          typeof parsedPayload.label === "string"
            ? parsedPayload.label
            : "External Device Detected",
        detail: parsedPayload.detail,
        deviceKind:
          typeof parsedPayload.deviceKind === "string"
            ? parsedPayload.deviceKind
            : null,
        flagged: true,
      });
      continue;
    }

    // snapshot
    const reason =
      typeof parsedPayload.reason === "string" ? parsedPayload.reason : null;
    const detail =
      typeof parsedPayload.detail === "string" ? parsedPayload.detail : null;
    const isCameraViolation =
      reason === "camera_blocked" || reason === "camera_unavailable";
    const isViolation = Boolean(parsedPayload.violation) || isCameraViolation;

    if (isCameraViolation) {
      cameraIssueCount += 1;
    }

    const reasonLabel =
      (reason && VIOLATION_REASON_LABELS[reason]) ||
      (isViolation ? "Integrity Violation Proof" : "Monitoring Snapshot");

    const snapEntry = {
      kind: "event",
      id: row.id ?? row.client_event_id ?? `event-${i}`,
      seq,
      type: row.type,
      clientTs: row.client_ts,
      receivedAt: row.received_at ?? null,
      offset,
      source: parsedPayload.source ?? "webcam",
      dataUrl: parsedPayload.dataUrl,
      violation: isViolation,
      reason,
      reasonLabel,
      detail,
      flagged: isViolation,
    };
    timeline.push(snapEntry);

    if (isViolation) {
      violationProofs.push({
        id: snapEntry.id,
        seq,
        clientTs: row.client_ts,
        offset,
        reason: reason ?? "violation",
        label: reasonLabel,
        detail,
        source: snapEntry.source,
        dataUrl: snapEntry.dataUrl,
      });
    }
  }

  if (openBlurEntry) {
    openBlurEntry.noReturnRecorded = true;
  }

  const lateSubmission = Boolean(session.late);
  const flaggedEventCount =
    blurCount +
    largePasteCount +
    largeCopyCount +
    noiseCount +
    micIssueCount +
    fullscreenExitCount +
    cameraIssueCount +
    externalDeviceCount +
    faceIssueCount;
  const flags = [];

  if (blurCount > TAB_SWITCH_FLAG_THRESHOLD) {
    flags.push({
      code: "EXCESSIVE_TAB_SWITCHES",
      label: "More than 3 tab switches",
      detail: `${blurCount} tab switches`,
    });
  }
  if (largePasteCount > 0) {
    flags.push({
      code: "LARGE_PASTE",
      label: "Paste or drop over 100 characters",
      detail: `${largePasteCount} event${largePasteCount === 1 ? "" : "s"}`,
    });
  }
  if (largeCopyCount > 0) {
    flags.push({
      code: "LARGE_COPY",
      label: "Copy or cut over 100 characters",
      detail: `${largeCopyCount} event${largeCopyCount === 1 ? "" : "s"}`,
    });
  }
  if (noiseCount > 0) {
    flags.push({
      code: "BACKGROUND_NOISE",
      label: "Background noise detected",
      detail: `${noiseCount} spike${noiseCount === 1 ? "" : "s"}`,
    });
  }
  if (micIssueCount > 0) {
    flags.push({
      code: "MIC_DISABLED",
      label: "Microphone disabled or muted",
      detail: `${micIssueCount} event${micIssueCount === 1 ? "" : "s"}`,
    });
  }
  if (fullscreenExitCount > 0) {
    flags.push({
      code: "FULLSCREEN_EXIT",
      label: "Exited fullscreen mode",
      detail: `${fullscreenExitCount} exit${fullscreenExitCount === 1 ? "" : "s"}`,
    });
  }
  if (cameraIssueCount > 0) {
    flags.push({
      code: "CAMERA_BLOCKED",
      label: "Camera obstructed or unavailable",
      detail: `${cameraIssueCount} event${cameraIssueCount === 1 ? "" : "s"}`,
    });
  }
  if (mobileCount > 0) {
    flags.push({
      code: "MOBILE_PHONE_DETECTED",
      label: "Mobile phone detected",
      detail: `${mobileCount} detection${mobileCount === 1 ? "" : "s"}`,
    });
  }
  if (externalDeviceCount > 0) {
    flags.push({
      code: "EXTERNAL_DEVICE",
      label: "External device or display detected",
      detail: `${externalDeviceCount} detection${
        externalDeviceCount === 1 ? "" : "s"
      }`,
    });
  }
  if (faceIssueCount > 0) {
    flags.push({
      code: "FACE_VIOLATION",
      label: "Face monitoring violation",
      detail: `${faceIssueCount} alert${faceIssueCount === 1 ? "" : "s"}`,
    });
  }
  if (lateSubmission) {
    flags.push({
      code: "LATE_SUBMISSION",
      label: "Late submission",
      detail: "Submitted after grace period",
    });
  }

  return {
    timeline,
    violationProofs,
    summary: {
      blurCount,
      largePasteCount,
      copyCount,
      largeCopyCount,
      noiseCount,
      micIssueCount,
      fullscreenExitCount,
      cameraIssueCount,
      externalDeviceCount,
      mobileCount,
      faceIssueCount,
      violationProofCount: violationProofs.length,
      lateSubmission,
      flaggedEventCount,
      flags,
    },
  };
}

function sanitizeCsvCell(value) {
  let str = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Filter reviewer roster sessions consistently for UI display and report exports.
 */
export function filterReviewerSessions(sessions = [], filters = {}) {
  const statusFilter =
    typeof filters.status === "string" && filters.status.trim()
      ? filters.status.trim()
      : "all";
  const flagFilter =
    typeof filters.flag === "string" && filters.flag.trim()
      ? filters.flag.trim()
      : "all";
  const scoreFilter =
    typeof filters.score === "string" && filters.score.trim()
      ? filters.score.trim()
      : "all";
  const questionFilter =
    typeof filters.question === "string" && filters.question.trim()
      ? filters.question.trim()
      : "all";
  const languageFilter =
    typeof filters.language === "string" && filters.language.trim()
      ? filters.language.trim()
      : "all";
  const query =
    typeof filters.q === "string" ? filters.q.trim().toLowerCase() : "";

  return sessions.filter((s) => {
    if (statusFilter !== "all" && s.status !== statusFilter) {
      return false;
    }

    const sum = s.summary ?? {};
    const isFlagged = (s.flaggedCount ?? 0) > 0 || Boolean(s.late);

    if (flagFilter === "flagged" && !isFlagged) return false;
    if (flagFilter === "clean" && isFlagged) return false;
    if (flagFilter === "late" && !s.late) return false;
    if (flagFilter === "mic_disabled" && (sum.micIssueCount ?? 0) === 0) return false;
    if (flagFilter === "fullscreen_exit" && (sum.fullscreenExitCount ?? 0) === 0) return false;
    if (
      flagFilter === "mobile_or_device" &&
      (sum.mobileCount ?? 0) === 0 &&
      (sum.externalDeviceCount ?? 0) === 0
    ) {
      return false;
    }
    if (
      flagFilter === "camera_or_face" &&
      (sum.cameraIssueCount ?? 0) === 0 &&
      (sum.faceIssueCount ?? 0) === 0
    ) {
      return false;
    }
    if (flagFilter === "tab_switch" && (sum.blurCount ?? 0) === 0) return false;
    if (
      flagFilter === "large_clipboard" &&
      (sum.largePasteCount ?? 0) === 0 &&
      (sum.largeCopyCount ?? 0) === 0
    ) {
      return false;
    }

    const hasScore = s.score !== null && s.score !== undefined;
    if (scoreFilter === "scored" && !hasScore) return false;
    if (scoreFilter === "unscored" && hasScore) return false;

    if (questionFilter !== "all" && s.question?.id !== questionFilter) {
      return false;
    }

    if (languageFilter !== "all" && (s.language ?? "javascript") !== languageFilter) {
      return false;
    }

    if (query) {
      const hay = `${s.name ?? ""} ${s.email ?? ""} ${s.question?.title ?? ""}`.toLowerCase();
      if (!hay.includes(query)) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Serialize active reviewer filters into a query string (empty string if all defaults).
 */
export function buildReportFilterQuery(filters = {}) {
  const params = new URLSearchParams();
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  if (filters.flag && filters.flag !== "all") params.set("flag", filters.flag);
  if (filters.score && filters.score !== "all") params.set("score", filters.score);
  if (filters.question && filters.question !== "all") params.set("question", filters.question);
  if (filters.language && filters.language !== "all") params.set("language", filters.language);
  if (filters.q && filters.q.trim()) params.set("q", filters.q.trim());
  return params.toString();
}

/**
 * Generate an RFC-4180 CSV summary report across candidate assessment attempts.
 */
export function buildAllStudentsCsvReport(sessions = []) {
  const headers = [
    "Session ID",
    "Candidate Name",
    "Candidate Email",
    "Status",
    "Score",
    "Assigned Problem",
    "Difficulty",
    "Language",
    "Test Verdict",
    "Tests Passed",
    "Total Tests",
    "Started At (ISO)",
    "Submitted At (ISO)",
    "Late",
    "Tab Switches",
    "Large Pastes",
    "Copy/Cut Events",
    "Background Noise Spikes",
    "Mic Disabled Events",
    "Fullscreen Exits",
    "External Devices",
    "Mobile Phones",
    "Face Alerts",
    "Camera Issues",
    "Violation Proof Photos",
    "Flagged Events Total",
    "Flags Summary",
  ];

  const rows = [headers.map(sanitizeCsvCell).join(",")];
  for (const s of sessions) {
    const sum = s.summary ?? {};
    const flagText = Array.isArray(sum.flags)
      ? sum.flags.map((f) => `${f.label} (${f.detail})`).join("; ")
      : "";
    const row = [
      s.id,
      s.name,
      s.email,
      s.status,
      s.score !== null && s.score !== undefined ? s.score : "Not scored",
      s.question?.title ?? "",
      s.question?.difficulty ?? "",
      s.language ?? "javascript",
      s.testSummary?.verdict ?? "Not run",
      s.testSummary?.passedCount ?? "",
      s.testSummary?.totalCount ?? "",
      s.startedAt ? new Date(s.startedAt).toISOString() : "",
      s.submittedAt ? new Date(s.submittedAt).toISOString() : "",
      s.late ? "Yes" : "No",
      sum.blurCount ?? 0,
      sum.largePasteCount ?? 0,
      sum.copyCount ?? 0,
      sum.noiseCount ?? 0,
      sum.micIssueCount ?? 0,
      sum.fullscreenExitCount ?? 0,
      sum.externalDeviceCount ?? 0,
      sum.mobileCount ?? 0,
      sum.faceIssueCount ?? 0,
      sum.cameraIssueCount ?? 0,
      sum.violationProofCount ?? 0,
      sum.flaggedEventCount ?? s.flaggedCount ?? 0,
      flagText || "None",
    ];
    rows.push(row.map(sanitizeCsvCell).join(","));
  }

  return rows.join("\r\n") + "\r\n";
}

/**
 * Aggregate flagged event counts per session ID for the roster.
 */
export function countFlaggedEventsBySession(rows = []) {
  const counts = new Map();
  for (const row of rows) {
    if (!row?.session_id) {
      continue;
    }
    if (
      row.type === "integrity_blur" ||
      row.type === "background_noise" ||
      row.type === "mic_disabled" ||
      row.type === "fullscreen_exit" ||
      row.type === "external_device" ||
      row.type === "face_violation"
    ) {
      counts.set(row.session_id, (counts.get(row.session_id) ?? 0) + 1);
    } else if (
      row.type === "clipboard_paste" ||
      row.type === "clipboard_copy"
    ) {
      const parsed = parsePayloadSafely(row.payload);
      if (
        parsed &&
        Number.isInteger(parsed.length) &&
        parsed.length > LARGE_PASTE_THRESHOLD
      ) {
        counts.set(row.session_id, (counts.get(row.session_id) ?? 0) + 1);
      }
    } else if (row.type === "snapshot") {
      const parsed = parsePayloadSafely(row.payload);
      if (
        parsed &&
        (parsed.reason === "camera_blocked" ||
          parsed.reason === "camera_unavailable")
      ) {
        counts.set(row.session_id, (counts.get(row.session_id) ?? 0) + 1);
      }
    }
  }
  return counts;
}
