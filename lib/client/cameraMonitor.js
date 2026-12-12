import { MAX_SNAPSHOT_DATA_URL_LENGTH } from "@/lib/services/constants.js";

const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 240;
const FALLBACK_WIDTH = 160;
const FALLBACK_HEIGHT = 120;

/**
 * Request camera (and optional microphone) access for silent proctoring.
 * Falls back to video-only if no microphone hardware is attached.
 */
export async function requestCameraAndMicStream({
  mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null,
} = {}) {
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
    return {
      ok: false,
      code: "MEDIA_UNSUPPORTED",
      message: "Camera access is unavailable in this browser.",
    };
  }

  let stream = null;
  try {
    stream = await mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (err) {
    if (
      err?.name === "NotFoundError" ||
      err?.name === "DevicesNotFoundError" ||
      err?.name === "OverconstrainedError"
    ) {
      try {
        stream = await mediaDevices.getUserMedia({ video: true });
      } catch (videoErr) {
        return mapMediaError(videoErr);
      }
    } else {
      return mapMediaError(err);
    }
  }

  if (!stream || stream.getVideoTracks().length === 0) {
    stopMediaStream(stream);
    return {
      ok: false,
      code: "MISSING_VIDEO_TRACK",
      message:
        "No active camera video track was detected. Please connect or enable your camera.",
    };
  }

  return { ok: true, stream };
}

function mapMediaError(err) {
  const name = err?.name || "CAMERA_UNAVAILABLE";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      ok: false,
      code: "PERMISSION_DENIED",
      message:
        "Camera permission was denied. Please allow camera access in your browser to start the assessment.",
    };
  }
  return {
    ok: false,
    code: name,
    message:
      err?.message || "Unable to access camera. Check browser permissions.",
  };
}

/**
 * Stop all active audio/video tracks on a MediaStream safely.
 */
export function stopMediaStream(stream) {
  if (!stream || typeof stream.getTracks !== "function") {
    return;
  }
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already stopped tracks
    }
  }
}

/**
 * Compute mean pixel luminance and standard deviation (0-255) from canvas RGBA data.
 * Used to detect a covered, taped, or completely dark camera lens.
 */
export function analyzeFrameLuminance(rgbaBytes) {
  if (!rgbaBytes || rgbaBytes.length < 4) {
    return { avgLuma: 0, stdDev: 0, isBlocked: true };
  }

  let count = 0;
  let sum = 0;
  let sumSq = 0;
  // Step by 16 bytes (every 4th pixel) for fast, low-overhead scanning
  for (let i = 0; i + 2 < rgbaBytes.length; i += 16) {
    const luma =
      0.299 * rgbaBytes[i] +
      0.587 * rgbaBytes[i + 1] +
      0.114 * rgbaBytes[i + 2];
    sum += luma;
    sumSq += luma * luma;
    count += 1;
  }

  if (count === 0) {
    return { avgLuma: 0, stdDev: 0, isBlocked: true };
  }

  const avgLuma = sum / count;
  const variance = Math.max(0, sumSq / count - avgLuma * avgLuma);
  const stdDev = Math.sqrt(variance);
  const isBlocked = avgLuma < 8 && stdDev < 3;

  return {
    avgLuma: Number(avgLuma.toFixed(2)),
    stdDev: Number(stdDev.toFixed(2)),
    isBlocked,
  };
}

const GRID_COLS = 8;
const GRID_ROWS = 6;

/**
 * Downsample RGBA pixel buffer into an 8x6 spatial luminance grid (48 cells).
 */
export function computeFrameGrid(rgbaBytes, width, height) {
  if (!rgbaBytes || !width || !height || rgbaBytes.length < width * height * 4) {
    return null;
  }

  const cells = [];
  const cellW = Math.max(1, Math.floor(width / GRID_COLS));
  const cellH = Math.max(1, Math.floor(height / GRID_ROWS));

  for (let row = 0; row < GRID_ROWS; row++) {
    for (let col = 0; col < GRID_COLS; col++) {
      let sum = 0;
      let count = 0;
      const startY = row * cellH;
      const endY = Math.min(height, startY + cellH);
      const startX = col * cellW;
      const endX = Math.min(width, startX + cellW);

      for (let y = startY; y < endY; y += 2) {
        for (let x = startX; x < endX; x += 2) {
          const idx = (y * width + x) * 4;
          const luma =
            0.299 * rgbaBytes[idx] +
            0.587 * rgbaBytes[idx + 1] +
            0.114 * rgbaBytes[idx + 2];
          sum += luma;
          count += 1;
        }
      }
      cells.push(count > 0 ? sum / count : 0);
    }
  }
  return cells;
}

/**
 * Compare current 8x6 camera grid against calm baseline to detect:
 * - covered/dark lens
 * - glowing phone/tablet screen glare
 * - handheld object/device occluding a major portion of the frame
 */
export function evaluateCameraGridAnomaly(cells, baselineCells, overallMetrics) {
  if (!Array.isArray(cells) || cells.length === 0) {
    return { kind: null, nextBaseline: baselineCells };
  }

  if (overallMetrics?.isBlocked) {
    return {
      kind: "camera_blocked",
      subtype: "camera_blocked",
      label: "Camera Lens Blocked / Dark",
      detail: "Camera lens appears covered or completely dark",
      nextBaseline: baselineCells,
    };
  }

  if (!Array.isArray(baselineCells) || baselineCells.length !== cells.length) {
    return { kind: null, nextBaseline: [...cells] };
  }

  let brightGlareCells = 0;
  let strongDeltaCells = 0;

  for (let i = 0; i < cells.length; i++) {
    const curr = cells[i];
    const base = baselineCells[i];
    const diff = curr - base;

    if (
      (curr >= 170 && diff >= 30) ||
      (curr >= 225 && base < 190)
    ) {
      brightGlareCells += 1;
    }
    if (Math.abs(diff) >= 38) {
      strongDeltaCells += 1;
    }
  }

  if (brightGlareCells >= 2 && brightGlareCells <= 36) {
    return {
      kind: "external_device",
      subtype: "phone_screen_glare",
      label: "External Screen / Phone Detected",
      detail: `Bright phone or external screen detected in camera view (${brightGlareCells} regions)`,
      nextBaseline: baselineCells,
    };
  }

  if (strongDeltaCells >= 8 && strongDeltaCells <= 45) {
    return {
      kind: "external_device",
      subtype: "camera_device_object",
      label: "External Device / Object on Camera",
      detail: `Handheld phone or external object detected in camera view (${strongDeltaCells}/${cells.length} regions shifted)`,
      nextBaseline: baselineCells,
    };
  }

  // Slowly adapt baseline only when scene is calm so daylight drift doesn't trigger false alerts.
  const nextBaseline =
    strongDeltaCells <= 6
      ? baselineCells.map((b, i) => 0.94 * b + 0.06 * cells[i])
      : baselineCells;

  return { kind: null, nextBaseline };
}

function formatOverlayClock(timestamp) {
  const date = new Date(Number.isFinite(timestamp) ? timestamp : Date.now());
  return [
    String(date.getHours()).padStart(2, "0"),
    String(date.getMinutes()).padStart(2, "0"),
    String(date.getSeconds()).padStart(2, "0"),
  ].join(":");
}

function renderFallbackProofJpeg(doc, label, timestamp) {
  if (doc && typeof doc.createElement === "function") {
    const canvas = doc.createElement("canvas");
    if (canvas && typeof canvas.getContext === "function") {
      canvas.width = FALLBACK_WIDTH;
      canvas.height = FALLBACK_HEIGHT;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#0b1120";
        ctx.fillRect(0, 0, FALLBACK_WIDTH, FALLBACK_HEIGHT);
        ctx.strokeStyle = "#f87171";
        ctx.lineWidth = 2;
        ctx.strokeRect(4, 4, FALLBACK_WIDTH - 8, FALLBACK_HEIGHT - 8);
        ctx.fillStyle = "#f87171";
        ctx.font = "bold 11px monospace";
        ctx.fillText("CAMERA UNAVAILABLE", 14, 52);
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "10px monospace";
        ctx.fillText((label || "VIOLATION").slice(0, 22), 14, 70);
        ctx.fillText(formatOverlayClock(timestamp), 14, 88);
        if (typeof canvas.toDataURL === "function") {
          const url = canvas.toDataURL("image/jpeg", 0.6);
          if (url && url.startsWith("data:image/jpeg;base64,")) {
            return url;
          }
        }
      }
    }
  }
  return "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";
}

/**
 * Inspect whether an active hidden <video> element currently shows a dark/covered lens.
 */
export function probeVideoFrameBlocked(
  videoEl,
  { doc = typeof document !== "undefined" ? document : null } = {}
) {
  if (
    !videoEl ||
    !videoEl.videoWidth ||
    !videoEl.videoHeight ||
    (typeof videoEl.readyState === "number" && videoEl.readyState < 2) ||
    !doc ||
    typeof doc.createElement !== "function"
  ) {
    return { ready: false, isBlocked: false };
  }

  const canvas = doc.createElement("canvas");
  if (!canvas || typeof canvas.getContext !== "function") {
    return { ready: false, isBlocked: false };
  }
  canvas.width = FALLBACK_WIDTH;
  canvas.height = FALLBACK_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return { ready: false, isBlocked: false };
  }

  ctx.drawImage(videoEl, 0, 0, FALLBACK_WIDTH, FALLBACK_HEIGHT);
  if (typeof ctx.getImageData !== "function") {
    return { ready: true, isBlocked: false };
  }
  const metrics = analyzeFrameLuminance(
    ctx.getImageData(0, 0, FALLBACK_WIDTH, FALLBACK_HEIGHT).data
  );
  return { ready: true, ...metrics };
}

/**
 * Sample live hidden <video> frame pixels and evaluate both lens block and visual phone/device anomalies.
 */
export function inspectCameraFrame(
  videoEl,
  baselineCells,
  { doc = typeof document !== "undefined" ? document : null } = {}
) {
  if (
    !videoEl ||
    !videoEl.videoWidth ||
    !videoEl.videoHeight ||
    (typeof videoEl.readyState === "number" && videoEl.readyState < 2) ||
    !doc ||
    typeof doc.createElement !== "function"
  ) {
    return { ready: false, kind: null, nextBaseline: baselineCells };
  }

  const canvas = doc.createElement("canvas");
  if (!canvas || typeof canvas.getContext !== "function") {
    return { ready: false, kind: null, nextBaseline: baselineCells };
  }
  canvas.width = FALLBACK_WIDTH;
  canvas.height = FALLBACK_HEIGHT;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return { ready: false, kind: null, nextBaseline: baselineCells };
  }

  ctx.drawImage(videoEl, 0, 0, FALLBACK_WIDTH, FALLBACK_HEIGHT);
  if (typeof ctx.getImageData !== "function") {
    return { ready: true, kind: null, nextBaseline: baselineCells };
  }
  const rgba = ctx.getImageData(0, 0, FALLBACK_WIDTH, FALLBACK_HEIGHT).data;
  const metrics = analyzeFrameLuminance(rgba);
  const grid = computeFrameGrid(rgba, FALLBACK_WIDTH, FALLBACK_HEIGHT);
  const evaluation = evaluateCameraGridAnomaly(grid, baselineCells, metrics);
  return {
    ready: true,
    ...metrics,
    ...evaluation,
  };
}

/**
 * Silently capture a JPEG proof photo from the hidden <video> element onto an offscreen canvas.
 */
export function captureProofSnapshot({
  videoEl,
  reason = "violation",
  detail = "",
  violation = true,
  timestamp = Date.now(),
  doc = typeof document !== "undefined" ? document : null,
} = {}) {
  const hasLiveFrame =
    Boolean(videoEl) &&
    Number(videoEl.videoWidth) > 0 &&
    Number(videoEl.videoHeight) > 0 &&
    (typeof videoEl.readyState !== "number" || videoEl.readyState >= 2);

  if (!hasLiveFrame || !doc || typeof doc.createElement !== "function") {
    return {
      dataUrl: renderFallbackProofJpeg(doc, reason.toUpperCase(), timestamp),
      source: "unavailable",
      violation: true,
      reason: reason || "camera_unavailable",
      detail: detail || "Camera feed unavailable during capture",
      isBlocked: true,
    };
  }

  const encodeAtSize = (width, height, quality) => {
    const canvas = doc.createElement("canvas");
    if (!canvas || typeof canvas.getContext !== "function") {
      return null;
    }
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return null;
    }

    ctx.drawImage(videoEl, 0, 0, width, height);

    let lumaInfo = { isBlocked: false };
    if (typeof ctx.getImageData === "function") {
      try {
        lumaInfo = analyzeFrameLuminance(
          ctx.getImageData(0, 0, width, height).data
        );
      } catch {
        // Ignore mock canvas readback errors in unit tests
      }
    }

    // Compact dark corner timestamp + violation badge on proof frame for audit traceability
    ctx.fillStyle = "rgba(7, 11, 20, 0.72)";
    ctx.fillRect(0, height - 20, width, 20);
    ctx.fillStyle = violation ? "#f87171" : "#60a5fa";
    ctx.font = "bold 10px monospace";
    const stamp = `${formatOverlayClock(timestamp)} | ${(reason || "proof").slice(0, 18)}`;
    ctx.fillText(stamp, 6, height - 6);

    if (typeof canvas.toDataURL !== "function") {
      return null;
    }
    return {
      dataUrl: canvas.toDataURL("image/jpeg", quality),
      isBlocked: lumaInfo.isBlocked,
    };
  };

  let encoded = encodeAtSize(DEFAULT_WIDTH, DEFAULT_HEIGHT, 0.58);
  if (
    encoded &&
    encoded.dataUrl &&
    encoded.dataUrl.length > MAX_SNAPSHOT_DATA_URL_LENGTH
  ) {
    encoded = encodeAtSize(FALLBACK_WIDTH, FALLBACK_HEIGHT, 0.52);
  }

  if (!encoded || !encoded.dataUrl?.startsWith("data:image/jpeg;base64,")) {
    return {
      dataUrl: renderFallbackProofJpeg(doc, reason.toUpperCase(), timestamp),
      source: "unavailable",
      violation: true,
      reason: reason || "camera_unavailable",
      detail: detail || "Failed to encode webcam proof frame",
      isBlocked: true,
    };
  }

  return {
    dataUrl: encoded.dataUrl,
    source: "webcam",
    violation: Boolean(violation),
    reason,
    detail,
    isBlocked: encoded.isBlocked,
  };
}
