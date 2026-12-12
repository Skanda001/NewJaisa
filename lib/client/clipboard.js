/**
 * Extract pasted character length without retaining or throwing on unavailable clipboard data.
 */
export function extractPasteLength(event) {
  try {
    const dt = event?.clipboardData;
    if (!dt || typeof dt.getData !== "function") {
      return 0;
    }
    const text = dt.getData("text/plain") || dt.getData("text") || "";
    return typeof text === "string" ? text.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Extract dragged-and-dropped text character length safely.
 */
export function extractDropLength(event) {
  try {
    const dt = event?.dataTransfer;
    if (!dt || typeof dt.getData !== "function") {
      return 0;
    }
    const text = dt.getData("text/plain") || dt.getData("text") || "";
    return typeof text === "string" ? text.length : 0;
  } catch {
    return 0;
  }
}

/**
 * Build a privacy-preserving clipboard/drop telemetry payload (length only, never content).
 */
export function buildClipboardPayload(source, length) {
  const safeLength =
    typeof length === "number" && Number.isFinite(length) && length >= 0
      ? Math.floor(length)
      : 0;
  return {
    source: source === "drop" ? "drop" : "paste",
    length: safeLength,
  };
}
