import {
  EVENT_TYPES,
  MAX_CODE_LENGTH,
  MAX_EMAIL_LENGTH,
  MAX_EVENTS_PER_BATCH,
  MAX_NAME_LENGTH,
  MAX_PASTE_LENGTH,
  MAX_SNAPSHOT_DATA_URL_LENGTH,
  SUPPORTED_LANGUAGES,
} from "./constants.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JPEG_DATA_URL_PREFIX = "data:image/jpeg;base64,";
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Normalize an email address for storage and uniqueness checks.
 */
export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

/**
 * Check if an identifier is a valid UUID string.
 */
export function isValidUuid(id) {
  return typeof id === "string" && UUID_RE.test(id);
}

/**
 * Validate candidate onboarding payload (name, email, and strict consent === true).
 */
export function validateOnboardingInput(body) {
  if (!isPlainObject(body)) {
    return {
      valid: false,
      errors: { form: "Request body must be a JSON object." },
      data: null,
    };
  }

  const errors = {};
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  const normalizedEmail = normalizeEmail(body.email);

  if (!rawName) {
    errors.name = "Name is required.";
  } else if (rawName.length > MAX_NAME_LENGTH) {
    errors.name = `Name must be ${MAX_NAME_LENGTH} characters or fewer.`;
  }

  if (!normalizedEmail) {
    errors.email = "Email is required.";
  } else if (normalizedEmail.length > MAX_EMAIL_LENGTH) {
    errors.email = `Email must be ${MAX_EMAIL_LENGTH} characters or fewer.`;
  } else if (!EMAIL_RE.test(normalizedEmail)) {
    errors.email = "Please enter a valid email address.";
  }

  if (body.consent !== true) {
    errors.consent =
      "You must accept camera, microphone, tab-switch, and clipboard monitoring consent to begin.";
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, errors, data: null };
  }

  return {
    valid: true,
    errors: {},
    data: {
      name: rawName,
      email: normalizedEmail,
      consent: true,
    },
  };
}

/**
 * Validate assessment code submission payload.
 */
export function validateCodeSubmission(body) {
  if (!isPlainObject(body)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }
  if (typeof body.code !== "string") {
    return { valid: false, error: "Code must be a string." };
  }
  if (body.code.length > MAX_CODE_LENGTH) {
    return {
      valid: false,
      error: `Code exceeds maximum length of ${MAX_CODE_LENGTH} characters.`,
    };
  }

  let testSummary = null;
  if (isPlainObject(body.testSummary)) {
    const passed = body.testSummary.passedCount;
    const total = body.testSummary.totalCount;
    if (
      Number.isInteger(passed) &&
      Number.isInteger(total) &&
      total > 0 &&
      total <= 50 &&
      passed >= 0 &&
      passed <= total
    ) {
      testSummary = {
        passedCount: passed,
        totalCount: total,
        verdict:
          typeof body.testSummary.verdict === "string"
            ? body.testSummary.verdict.slice(0, 40)
            : passed === total
            ? "Accepted"
            : "Failed",
        ...(typeof body.testSummary.runtimeMs === "number" &&
        Number.isFinite(body.testSummary.runtimeMs)
          ? { runtimeMs: Math.max(0, Math.round(body.testSummary.runtimeMs)) }
          : {}),
      };
    }
  }

  let language = "javascript";
  if (typeof body.language === "string" && body.language.trim().length > 0) {
    const cleanLang = body.language.trim().toLowerCase();
    if (!SUPPORTED_LANGUAGES.includes(cleanLang)) {
      return {
        valid: false,
        error: `Unsupported language: ${body.language}.`,
      };
    }
    language = cleanLang;
  }

  return { valid: true, code: body.code, language, testSummary };
}

/**
 * Validate reviewer score update payload (integer 0-100).
 */
export function validateScoreInput(body) {
  if (!isPlainObject(body)) {
    return { valid: false, error: "Request body must be a JSON object." };
  }
  const { score } = body;
  if (!Number.isInteger(score) || score < 0 || score > 100) {
    return {
      valid: false,
      error: "Score must be an integer between 0 and 100.",
    };
  }
  return { valid: true, score };
}

/**
 * Validate a JPEG base64 snapshot data URL within the allowed size limit.
 */
export function isValidSnapshotDataUrl(value) {
  if (typeof value !== "string") {
    return false;
  }
  if (
    !value.startsWith(JPEG_DATA_URL_PREFIX) ||
    value.length > MAX_SNAPSHOT_DATA_URL_LENGTH
  ) {
    return false;
  }
  const base64 = value.slice(JPEG_DATA_URL_PREFIX.length);
  return base64.length > 0 && BASE64_RE.test(base64);
}

/**
 * Validate and canonicalize a single telemetry event.
 */
export function validateTelemetryEvent(raw) {
  if (!isPlainObject(raw)) {
    return { valid: false, reason: "Event must be an object." };
  }

  const { clientEventId, seq, type, clientTs, payload } = raw;

  if (
    typeof clientEventId !== "string" ||
    clientEventId.trim().length === 0 ||
    clientEventId.length > 128
  ) {
    return { valid: false, reason: "Invalid clientEventId." };
  }

  if (!Number.isInteger(seq) || seq < 0 || seq > 1_000_000_000) {
    return { valid: false, reason: "Invalid sequence number." };
  }

  if (typeof type !== "string" || !EVENT_TYPES.includes(type)) {
    return { valid: false, reason: "Unsupported event type." };
  }

  if (
    typeof clientTs !== "number" ||
    !Number.isFinite(clientTs) ||
    clientTs < 0
  ) {
    return { valid: false, reason: "Invalid clientTs." };
  }

  if (!isPlainObject(payload)) {
    return { valid: false, reason: "Payload must be an object." };
  }

  let canonicalPayload;

  if (type === "integrity_blur" || type === "integrity_focus") {
    const source =
      typeof payload.source === "string" && payload.source.length <= 32
        ? payload.source
        : "window";
    canonicalPayload = { source };
  } else if (type === "clipboard_paste") {
    const { length, source } = payload;
    if (
      !Number.isInteger(length) ||
      length < 0 ||
      length > MAX_PASTE_LENGTH
    ) {
      return { valid: false, reason: "Invalid clipboard length." };
    }
    const normalizedSource =
      source === "drop" || source === "paste" ? source : "paste";
    canonicalPayload = { source: normalizedSource, length };
  } else if (type === "clipboard_copy") {
    const { length, source } = payload;
    if (
      !Number.isInteger(length) ||
      length < 0 ||
      length > MAX_PASTE_LENGTH
    ) {
      return { valid: false, reason: "Invalid clipboard copy length." };
    }
    const normalizedSource =
      source === "cut" || source === "copy" ? source : "copy";
    canonicalPayload = { source: normalizedSource, length };
  } else if (type === "background_noise") {
    const { level, peakDb, durationMs } = payload;
    if (
      typeof level !== "number" ||
      !Number.isFinite(level) ||
      level < 0 ||
      level > 100
    ) {
      return { valid: false, reason: "Invalid background noise level." };
    }
    const safePeakDb =
      typeof peakDb === "number" && Number.isFinite(peakDb)
        ? Math.max(-100, Math.min(0, Math.round(peakDb)))
        : -30;
    const safeDurationMs =
      typeof durationMs === "number" &&
      Number.isFinite(durationMs) &&
      durationMs >= 0
        ? Math.min(600_000, Math.round(durationMs))
        : 1000;
    canonicalPayload = {
      level: Math.round(level),
      peakDb: safePeakDb,
      durationMs: safeDurationMs,
    };
  } else if (type === "external_device") {
    const cleanSubtype =
      typeof payload.subtype === "string" && payload.subtype.trim().length > 0
        ? payload.subtype.trim().slice(0, 48)
        : "external_peripheral";
    const cleanLabel =
      typeof payload.label === "string" && payload.label.trim().length > 0
        ? payload.label.trim().slice(0, 80)
        : "External Device Detected";
    const cleanDetail =
      typeof payload.detail === "string" && payload.detail.trim().length > 0
        ? payload.detail.trim().slice(0, 160)
        : "External peripheral or secondary display detected";
    const cleanKind =
      typeof payload.deviceKind === "string" &&
      payload.deviceKind.trim().length > 0
        ? payload.deviceKind.trim().slice(0, 32)
        : null;
    canonicalPayload = {
      subtype: cleanSubtype,
      label: cleanLabel,
      detail: cleanDetail,
      ...(cleanKind ? { deviceKind: cleanKind } : {}),
      ...(Number.isInteger(payload.count) && payload.count >= 0
        ? { count: payload.count }
        : {}),
    };
  } else if (type === "face_violation") {
    const cleanSubtype =
      typeof payload.subtype === "string" && payload.subtype.trim().length > 0
        ? payload.subtype.trim().slice(0, 48)
        : "face_violation";
    const cleanLabel =
      typeof payload.label === "string" && payload.label.trim().length > 0
        ? payload.label.trim().slice(0, 80)
        : "Face Monitoring Alert";
    const cleanDetail =
      typeof payload.detail === "string" && payload.detail.trim().length > 0
        ? payload.detail.trim().slice(0, 160)
        : "Camera face check flagged an anomaly";
    canonicalPayload = {
      subtype: cleanSubtype,
      label: cleanLabel,
      detail: cleanDetail,
      ...(Number.isInteger(payload.count) && payload.count >= 0
        ? { count: payload.count }
        : {}),
    };
  } else if (type === "mic_disabled") {
    const cleanReason =
      typeof payload.reason === "string" && payload.reason.trim().length > 0
        ? payload.reason.trim().slice(0, 48)
        : "mic_disabled";
    const cleanDetail =
      typeof payload.detail === "string" && payload.detail.trim().length > 0
        ? payload.detail.trim().slice(0, 160)
        : "Microphone access was disabled or muted during the assessment";
    canonicalPayload = {
      reason: cleanReason,
      detail: cleanDetail,
    };
  } else if (type === "fullscreen_exit") {
    const cleanReason =
      typeof payload.reason === "string" && payload.reason.trim().length > 0
        ? payload.reason.trim().slice(0, 48)
        : "exited_fullscreen";
    const cleanDetail =
      typeof payload.detail === "string" && payload.detail.trim().length > 0
        ? payload.detail.trim().slice(0, 160)
        : "Candidate exited fullscreen mode during the assessment";
    canonicalPayload = {
      reason: cleanReason,
      detail: cleanDetail,
    };
  } else if (type === "snapshot") {
    if (!isValidSnapshotDataUrl(payload.dataUrl)) {
      return {
        valid: false,
        reason: "Snapshot must be a valid JPEG data URL within size limits.",
      };
    }
    const cleanReason =
      typeof payload.reason === "string" && payload.reason.trim().length > 0
        ? payload.reason.trim().slice(0, 64)
        : null;
    const cleanDetail =
      typeof payload.detail === "string" && payload.detail.trim().length > 0
        ? payload.detail.trim().slice(0, 160)
        : null;
    canonicalPayload = {
      dataUrl: payload.dataUrl,
      ...(payload.source === "webcam" || payload.source === "unavailable"
        ? { source: payload.source }
        : {}),
      ...(payload.violation === true ? { violation: true } : {}),
      ...(cleanReason ? { reason: cleanReason } : {}),
      ...(cleanDetail ? { detail: cleanDetail } : {}),
    };
  }

  return {
    valid: true,
    event: {
      clientEventId: clientEventId.trim(),
      seq,
      type,
      clientTs: Math.round(clientTs),
      payload: canonicalPayload,
      payloadJson: JSON.stringify(canonicalPayload),
    },
  };
}

/**
 * Validate the outer shape of a telemetry event batch request.
 */
export function validateEventsBatchBody(body) {
  if (!isPlainObject(body) || !Array.isArray(body.events)) {
    return {
      valid: false,
      error: "Request body must contain an events array.",
    };
  }
  if (body.events.length > MAX_EVENTS_PER_BATCH) {
    return {
      valid: false,
      error: `Batch exceeds maximum of ${MAX_EVENTS_PER_BATCH} events.`,
    };
  }
  return { valid: true, events: body.events };
}
