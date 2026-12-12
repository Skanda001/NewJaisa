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
  let micBlocked = false;
  let micUnavailable = false;
  try {
    stream = await mediaDevices.getUserMedia({ video: true, audio: true });
  } catch (err) {
    if (err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError") {
      micBlocked = true;
    } else if (
      err?.name === "NotFoundError" ||
      err?.name === "DevicesNotFoundError"
    ) {
      micUnavailable = true;
    }
    try {
      // Fall back to video-only first so camera access succeeds independently.
      stream = await mediaDevices.getUserMedia({ video: true });
    } catch (videoErr) {
      return mapMediaError(videoErr);
    }
  }

  // Also request microphone permission explicitly if combined call left 0 audio tracks.
  if (stream && stream.getAudioTracks().length === 0) {
    try {
      const audioStream = await mediaDevices.getUserMedia({ audio: true });
      const audioTracks = audioStream?.getAudioTracks?.() ?? [];
      if (audioTracks.length > 0) {
        micBlocked = false;
        micUnavailable = false;
        if (typeof MediaStream === "function") {
          stream = new MediaStream([
            ...stream.getVideoTracks(),
            ...audioTracks,
          ]);
        } else if (typeof stream.addTrack === "function") {
          for (const t of audioTracks) {
            stream.addTrack(t);
          }
        }
      }
    } catch (audioErr) {
      if (
        audioErr?.name === "NotAllowedError" ||
        audioErr?.name === "PermissionDeniedError"
      ) {
        micBlocked = true;
        micUnavailable = false;
      } else {
        micUnavailable = true;
      }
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

  return { ok: true, stream, micBlocked, micUnavailable };
}

/**
 * Request a microphone-only stream inside a user gesture to re-enable mic monitoring mid-test.
 */
export async function requestMicrophoneOnlyStream({
  mediaDevices = typeof navigator !== "undefined" ? navigator.mediaDevices : null,
} = {}) {
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== "function") {
    return {
      ok: false,
      code: "MEDIA_UNSUPPORTED",
      message: "Microphone access is unavailable in this browser.",
    };
  }
  try {
    const stream = await mediaDevices.getUserMedia({ audio: true });
    if (!stream || stream.getAudioTracks().length === 0) {
      stopMediaStream(stream);
      return {
        ok: false,
        code: "MISSING_AUDIO_TRACK",
        message: "No active microphone input was found.",
      };
    }
    return { ok: true, stream };
  } catch (err) {
    return mapMediaError(err);
  }
}

function mapMediaError(err) {
  const name = err?.name || "CAMERA_UNAVAILABLE";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      ok: false,
      code: "PERMISSION_DENIED",
      message:
        "Camera permission was denied. Allow Camera in browser site settings on http://localhost:3000 and retry.",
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
const FINE_COLS = 16;
const FINE_ROWS = 12;
const MOBILE_MIN_FINE_CELLS = 4;
const MOBILE_MAX_GLARE_CELLS = 72;
const MOBILE_MAX_DARK_CELLS = 56;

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
 * Extract a 16x12 (192-cell) multi-feature grid capturing luminance, cool screen backlight
 * bias (B - R), and orthogonal edge energy for mobile phone detection.
 */
export function computeRichFrameGrid(rgbaBytes, width, height) {
  if (!rgbaBytes || !width || !height || rgbaBytes.length < width * height * 4) {
    return null;
  }

  const lumaAt = (x, y) => {
    const clampedX = Math.max(0, Math.min(width - 1, x));
    const clampedY = Math.max(0, Math.min(height - 1, y));
    const idx = (clampedY * width + clampedX) * 4;
    return (
      0.299 * rgbaBytes[idx] +
      0.587 * rgbaBytes[idx + 1] +
      0.114 * rgbaBytes[idx + 2]
    );
  };

  const cells = [];
  const cellW = Math.max(1, Math.floor(width / FINE_COLS));
  const cellH = Math.max(1, Math.floor(height / FINE_ROWS));

  for (let row = 0; row < FINE_ROWS; row++) {
    for (let col = 0; col < FINE_COLS; col++) {
      let sumLuma = 0;
      let sumCool = 0;
      let sumEdgeX = 0;
      let sumEdgeY = 0;
      let count = 0;
      const startY = row * cellH;
      const endY = Math.min(height, startY + cellH);
      const startX = col * cellW;
      const endX = Math.min(width, startX + cellW);

      for (let y = startY; y < endY; y += 2) {
        for (let x = startX; x < endX; x += 2) {
          const idx = (y * width + x) * 4;
          const r = rgbaBytes[idx];
          const g = rgbaBytes[idx + 1];
          const b = rgbaBytes[idx + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          const gx = Math.abs(luma - lumaAt(x - 2, y));
          const gy = Math.abs(luma - lumaAt(x, y - 2));
          sumLuma += luma;
          sumCool += b - r;
          sumEdgeX += gx;
          sumEdgeY += gy;
          count += 1;
        }
      }

      const denom = Math.max(1, count);
      const edgeX = sumEdgeX / denom;
      const edgeY = sumEdgeY / denom;
      cells.push({
        luma: sumLuma / denom,
        cool: sumCool / denom,
        edgeX,
        edgeY,
        edge: (edgeX + edgeY) * 0.5,
      });
    }
  }
  return cells;
}

function findLargestConnectedCluster(mask, cols, rows) {
  const visited = new Uint8Array(mask.length);
  let best = null;

  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || visited[i]) {
      continue;
    }
    const queue = [i];
    visited[i] = 1;
    const members = [];
    let minR = rows;
    let maxR = -1;
    let minC = cols;
    let maxC = -1;

    while (queue.length > 0) {
      const curr = queue.pop();
      members.push(curr);
      const r = Math.floor(curr / cols);
      const c = curr % cols;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;

      const neighbors = [
        r > 0 ? curr - cols : -1,
        r + 1 < rows ? curr + cols : -1,
        c > 0 ? curr - 1 : -1,
        c + 1 < cols ? curr + 1 : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && mask[n] && !visited[n]) {
          visited[n] = 1;
          queue.push(n);
        }
      }
    }

    const width = maxC - minC + 1;
    const height = maxR - minR + 1;
    if (!best || members.length > best.cells.length) {
      best = {
        cells: members,
        size: members.length,
        minR,
        maxR,
        minC,
        maxC,
        width,
        height,
        fillRatio: members.length / Math.max(1, width * height),
      };
    }
  }

  return best;
}

function inspectClusterSurroundings(cluster, grid, baselineGrid) {
  const memberSet = new Set(cluster.cells);
  let outerCount = 0;
  let outerLumaSum = 0;
  let outerCoolSum = 0;
  let outerSimilarBaseCount = 0;

  let innerLumaSum = 0;
  let innerCoolSum = 0;
  let innerAbsDiffSum = 0;
  let perimEdgeSum = 0;
  let perimCount = 0;

  for (const idx of cluster.cells) {
    const curr = grid[idx];
    const base = baselineGrid[idx];
    innerLumaSum += curr.luma;
    innerCoolSum += curr.cool;
    innerAbsDiffSum += Math.abs(curr.luma - base.luma);

    const r = Math.floor(idx / FINE_COLS);
    const c = idx % FINE_COLS;
    if (
      r === cluster.minR ||
      r === cluster.maxR ||
      c === cluster.minC ||
      c === cluster.maxC
    ) {
      perimEdgeSum += curr.edge;
      perimCount += 1;
    }
  }

  const meanInnerLuma = innerLumaSum / cluster.size;
  const meanInnerCool = innerCoolSum / cluster.size;
  const meanAbsDiff = innerAbsDiffSum / cluster.size;
  const perimEdge = perimEdgeSum / Math.max(1, perimCount);

  const r0 = Math.max(0, cluster.minR - 1);
  const r1 = Math.min(FINE_ROWS - 1, cluster.maxR + 1);
  const c0 = Math.max(0, cluster.minC - 1);
  const c1 = Math.min(FINE_COLS - 1, cluster.maxC + 1);

  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const idx = r * FINE_COLS + c;
      if (memberSet.has(idx)) {
        continue;
      }
      outerCount += 1;
      outerLumaSum += grid[idx].luma;
      outerCoolSum += grid[idx].cool;
      if (Math.abs(baselineGrid[idx].luma - meanInnerLuma) <= 18) {
        outerSimilarBaseCount += 1;
      }
    }
  }

  const meanOuterLuma =
    outerCount > 0 ? outerLumaSum / outerCount : meanInnerLuma;
  const meanOuterCool =
    outerCount > 0 ? outerCoolSum / outerCount : meanInnerCool;
  const similarBaseRatio =
    outerCount > 0 ? outerSimilarBaseCount / outerCount : 1;

  return {
    meanInnerLuma,
    meanInnerCool,
    meanAbsDiff,
    perimEdge,
    outerCount,
    meanOuterLuma,
    meanOuterCool,
    outerContrast: Math.abs(meanInnerLuma - meanOuterLuma),
    similarBaseRatio,
  };
}

function buildFaceCellMask(faceBoxes, frameWidth = 320, frameHeight = 240) {
  const mask = new Uint8Array(FINE_COLS * FINE_ROWS);
  if (!Array.isArray(faceBoxes) || faceBoxes.length === 0 || !frameWidth || !frameHeight) {
    return mask;
  }

  for (const box of faceBoxes) {
    const x0 = Math.floor((box.originX / frameWidth) * FINE_COLS) - 1;
    const x1 = Math.floor(((box.originX + box.width) / frameWidth) * FINE_COLS) + 1;
    const y0 = Math.floor((box.originY / frameHeight) * FINE_ROWS) - 1;
    const y1 = Math.floor(((box.originY + box.height) / frameHeight) * FINE_ROWS) + 1;

    for (let r = Math.max(0, y0); r <= Math.min(FINE_ROWS - 1, y1); r++) {
      for (let c = Math.max(0, x0); c <= Math.min(FINE_COLS - 1, x1); c++) {
        mask[r * FINE_COLS + c] = 1;
      }
    }
  }
  return mask;
}

/**
 * Multi-cue mobile phone visual detector on the 16x12 rich cell grid.
 * Uses ML face bounding boxes to mask candidate faces and yields dark-object checks
 * to MediaPipe ObjectDetector once real faces are active, preventing false face triggers.
 */
export function detectMobilePhoneInRichGrid(
  grid,
  baselineGrid,
  overallMetrics,
  {
    faceBoxes = [],
    mlActive = false,
    hasSeenFace = false,
    frameWidth = 320,
    frameHeight = 240,
  } = {}
) {
  if (!Array.isArray(grid) || grid.length !== FINE_COLS * FINE_ROWS) {
    return { kind: null, nextBaseline: baselineGrid };
  }

  if (overallMetrics?.isBlocked) {
    return {
      kind: "camera_blocked",
      subtype: "camera_blocked",
      label: "Camera Lens Blocked / Dark",
      detail: "Camera lens appears covered or completely dark",
      nextBaseline: baselineGrid,
    };
  }

  if (!Array.isArray(baselineGrid) || baselineGrid.length !== grid.length) {
    return { kind: null, nextBaseline: grid };
  }

  const faceMask = buildFaceCellMask(faceBoxes, frameWidth, frameHeight);
  const glareMask = new Uint8Array(grid.length);
  const staticGlareMask = new Uint8Array(grid.length);
  const changedMask = new Uint8Array(grid.length);
  let glareCount = 0;
  let changedCount = 0;

  for (let i = 0; i < grid.length; i++) {
    if (faceMask[i]) {
      continue;
    }
    const curr = grid[i];
    const base = baselineGrid[i];
    const lumaDiff = curr.luma - base.luma;
    const coolDiff = curr.cool - base.cool;
    const isNotWarmSkin = curr.cool >= -10;

    if (
      isNotWarmSkin &&
      ((curr.luma >= 192 && lumaDiff >= 36) ||
        (curr.luma >= 224 && base.luma < 185))
    ) {
      glareMask[i] = 1;
      glareCount += 1;
    }

    if (curr.luma >= 195 && curr.cool >= 6) {
      staticGlareMask[i] = 1;
    }

    if (
      isNotWarmSkin &&
      (Math.abs(lumaDiff) >= 28 || coolDiff >= 22)
    ) {
      changedMask[i] = 1;
      changedCount += 1;
    }
  }

  // Cue 1: Compact self-luminous mobile phone screen contrasting with its surroundings (not exposed room wall)
  const bestGlare = findLargestConnectedCluster(glareMask, FINE_COLS, FINE_ROWS);
  if (
    bestGlare &&
    bestGlare.size >= MOBILE_MIN_FINE_CELLS &&
    bestGlare.size <= MOBILE_MAX_GLARE_CELLS &&
    bestGlare.width >= 2 &&
    bestGlare.height >= 2 &&
    bestGlare.fillRatio >= 0.6
  ) {
    const stats = inspectClusterSurroundings(bestGlare, grid, baselineGrid);
    if (stats.meanInnerCool >= -8 && stats.meanInnerLuma - stats.meanOuterLuma >= 28 && stats.similarBaseRatio < 0.25) {
      return {
        kind: "external_device",
        subtype: "phone_screen_glare",
        label: "External Screen / Phone Detected",
        detail: `Backlit mobile phone screen detected in camera view (${bestGlare.size} cells, ${bestGlare.width}x${bestGlare.height})`,
        requiredFrames: 2,
        nextBaseline: baselineGrid,
      };
    }
  }

  // Cue 2: Self-framed backlit rectangular OLED/LCD screen against dark room/bezel
  const staticBox = findLargestConnectedCluster(
    staticGlareMask,
    FINE_COLS,
    FINE_ROWS
  );
  if (
    staticBox &&
    staticBox.size >= 5 &&
    staticBox.size <= 56 &&
    staticBox.width >= 2 &&
    staticBox.width <= 7 &&
    staticBox.height >= 2 &&
    staticBox.height <= 9 &&
    staticBox.fillRatio >= 0.68
  ) {
    const inStats = staticBox.cells.reduce(
      (acc, idx) => ({
        luma: acc.luma + grid[idx].luma,
        cool: acc.cool + grid[idx].cool,
      }),
      { luma: 0, cool: 0 }
    );
    const inLuma = inStats.luma / staticBox.size;
    const inCool = inStats.cool / staticBox.size;
    let darkOuter = 0;
    let totalOuter = 0;
    const r0 = Math.max(0, staticBox.minR - 1);
    const r1 = Math.min(FINE_ROWS - 1, staticBox.maxR + 1);
    const c0 = Math.max(0, staticBox.minC - 1);
    const c1 = Math.min(FINE_COLS - 1, staticBox.maxC + 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (
          r >= staticBox.minR &&
          r <= staticBox.maxR &&
          c >= staticBox.minC &&
          c <= staticBox.maxC
        ) {
          continue;
        }
        totalOuter += 1;
        if (grid[r * FINE_COLS + c].luma <= 90) {
          darkOuter += 1;
        }
      }
    }
    if (
      inLuma >= 195 &&
      inCool >= 6 &&
      totalOuter >= 6 &&
      darkOuter / totalOuter >= 0.7
    ) {
      return {
        kind: "external_device",
        subtype: "phone_screen_glare",
        label: "External Screen / Phone Detected",
        detail: `Illuminated rectangular phone screen detected against dark bezel (${staticBox.size} cells)`,
        requiredFrames: 2,
        nextBaseline: baselineGrid,
      };
    }
  }

  // Cue 3: When MediaPipe ML is live with a real candidate face, rely on ObjectDetector
  // for dark/matte phone classification; keep Cue 3 for fallback & synthetic test streams.
  const bestChanged =
    mlActive && (hasSeenFace || faceBoxes.length > 0)
      ? null
      : findLargestConnectedCluster(changedMask, FINE_COLS, FINE_ROWS);
  if (
    bestChanged &&
    bestChanged.size >= 6 &&
    bestChanged.size <= MOBILE_MAX_DARK_CELLS &&
    bestChanged.width >= 2 &&
    bestChanged.width <= 7 &&
    bestChanged.height >= 2 &&
    bestChanged.height <= 9 &&
    bestChanged.fillRatio >= 0.72
  ) {
    const stats = inspectClusterSurroundings(bestChanged, grid, baselineGrid);
    const aspect =
      Math.max(bestChanged.width, bestChanged.height) /
      Math.min(bestChanged.width, bestChanged.height);

    if (
      stats.meanInnerCool >= -10 &&
      stats.outerCount >= 8 &&
      stats.outerContrast >= 32 &&
      stats.similarBaseRatio < 0.25 &&
      stats.perimEdge >= 10 &&
      stats.meanAbsDiff >= 34 &&
      aspect <= 3.5
    ) {
      return {
        kind: "external_device",
        subtype: "mobile_phone_detected",
        label: "Mobile Phone Detected",
        detail: `Handheld mobile phone detected on camera (${bestChanged.size} cells, ${bestChanged.width}x${bestChanged.height})`,
        requiredFrames: 3,
        nextBaseline: baselineGrid,
      };
    }
  }

  // Gently adapt baseline only on genuinely calm frames; ignore moderate posture sway after brief drift.
  const nextBaseline =
    changedCount <= 4 && glareCount === 0
      ? baselineGrid.map((b, i) => ({
          luma: 0.96 * b.luma + 0.04 * grid[i].luma,
          cool: 0.96 * b.cool + 0.04 * grid[i].cool,
          edgeX: 0.96 * b.edgeX + 0.04 * grid[i].edgeX,
          edgeY: 0.96 * b.edgeY + 0.04 * grid[i].edgeY,
          edge: 0.96 * b.edge + 0.04 * grid[i].edge,
        }))
      : baselineGrid;

  return { kind: null, nextBaseline };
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
      immediate: true,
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
      immediate: brightGlareCells >= 3,
      nextBaseline: baselineCells,
    };
  }

  if (strongDeltaCells >= 8 && strongDeltaCells <= 45) {
    return {
      kind: "external_device",
      subtype: "camera_device_object",
      label: "External Device / Object on Camera",
      detail: `Handheld phone or external object detected in camera view (${strongDeltaCells}/${cells.length} regions shifted)`,
      immediate: false,
      nextBaseline: baselineCells,
    };
  }

  // Slowly adapt baseline only when scene is calm so daylight drift doesn't trigger false alerts.
  const nextBaseline =
    strongDeltaCells <= 3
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
  {
    doc = typeof document !== "undefined" ? document : null,
    faceBoxes = [],
    mlActive = false,
    hasSeenFace = false,
    frameWidth = 320,
    frameHeight = 240,
  } = {}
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
  const coarseGrid = computeFrameGrid(rgba, FALLBACK_WIDTH, FALLBACK_HEIGHT);

  if (Array.isArray(baselineCells)) {
    const legacyEval = evaluateCameraGridAnomaly(coarseGrid, baselineCells, metrics);
    return {
      ready: true,
      ...metrics,
      ...legacyEval,
    };
  }

  const richGrid = computeRichFrameGrid(rgba, FALLBACK_WIDTH, FALLBACK_HEIGHT);
  const richEval = detectMobilePhoneInRichGrid(
    richGrid,
    baselineCells?.fine ?? null,
    metrics,
    {
      faceBoxes,
      mlActive,
      hasSeenFace,
      frameWidth,
      frameHeight,
    }
  );

  return {
    ready: true,
    ...metrics,
    ...richEval,
    nextBaseline: {
      fine: richEval.nextBaseline,
    },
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
