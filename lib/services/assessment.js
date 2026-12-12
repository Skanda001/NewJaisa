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
  let prevSeq = null;
  let openBlurEntry = null;
  let blurCount = 0;
  let largePasteCount = 0;
  let copyCount = 0;
  let largeCopyCount = 0;
  let noiseCount = 0;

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

    // snapshot
    timeline.push({
      kind: "event",
      id: row.id ?? row.client_event_id ?? `event-${i}`,
      seq,
      type: row.type,
      clientTs: row.client_ts,
      receivedAt: row.received_at ?? null,
      offset,
      source: parsedPayload.source ?? "webcam",
      dataUrl: parsedPayload.dataUrl,
      flagged: false,
    });
  }

  if (openBlurEntry) {
    openBlurEntry.noReturnRecorded = true;
  }

  const lateSubmission = Boolean(session.late);
  const flaggedEventCount =
    blurCount + largePasteCount + largeCopyCount + noiseCount;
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
  if (lateSubmission) {
    flags.push({
      code: "LATE_SUBMISSION",
      label: "Late submission",
      detail: "Submitted after grace period",
    });
  }

  return {
    timeline,
    summary: {
      blurCount,
      largePasteCount,
      copyCount,
      largeCopyCount,
      noiseCount,
      lateSubmission,
      flaggedEventCount,
      flags,
    },
  };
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
    if (row.type === "integrity_blur" || row.type === "background_noise") {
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
    }
  }
  return counts;
}
