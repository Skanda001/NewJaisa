export const DEFAULT_WASM_PATH = "/mediapipe/wasm";
export const DEFAULT_FACE_MODEL_PATH = "/models/blaze_face_short_range.tflite";
export const DEFAULT_OBJECT_MODEL_PATH = "/models/efficientdet_lite0.tflite";

const DEFAULT_WIDTH = 320;
const DEFAULT_HEIGHT = 240;

/**
 * Convert MediaPipe FaceDetector detections into normalized pixel bounding boxes.
 */
export function extractFaceBoxes(
  faceResult,
  minScore = 0.55
) {
  const detections = Array.isArray(faceResult?.detections)
    ? faceResult.detections
    : [];
  const boxes = [];

  for (const det of detections) {
    const score = Number(det?.categories?.[0]?.score ?? 1);
    const box = det?.boundingBox;
    if (!box || !Number.isFinite(score) || score < minScore) {
      continue;
    }
    if (
      !Number.isFinite(box.originX) ||
      !Number.isFinite(box.originY) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      box.width <= 0 ||
      box.height <= 0
    ) {
      continue;
    }
    boxes.push({
      originX: box.originX,
      originY: box.originY,
      width: box.width,
      height: box.height,
      score,
    });
  }

  return boxes;
}

/**
 * Extract mobile phone detections ("cell phone") from MediaPipe ObjectDetector results.
 */
export function extractPhoneDetections(objectResult, minScore = 0.4) {
  const detections = Array.isArray(objectResult?.detections)
    ? objectResult.detections
    : [];
  const matches = [];

  for (const det of detections) {
    const categories = Array.isArray(det?.categories) ? det.categories : [];
    const phoneCat = categories.find(
      (cat) =>
        typeof cat?.categoryName === "string" &&
        cat.categoryName.toLowerCase().trim() === "cell phone" &&
        Number.isFinite(cat?.score) &&
        cat.score >= minScore
    );
    if (!phoneCat) {
      continue;
    }
    matches.push({
      categoryName: "cell phone",
      score: phoneCat.score,
      boundingBox: det?.boundingBox ?? null,
    });
  }

  matches.sort((a, b) => b.score - a.score);
  return matches;
}

/**
 * Pure ML decision logic mapping FaceDetector + ObjectDetector outputs into
 * proctoring violation findings without false-triggering on single-face motion.
 */
export function evaluateMlCameraSignals({
  objectResult = null,
  faceResult = null,
  hasSeenFace = false,
} = {}) {
  const faceBoxes = extractFaceBoxes(faceResult, 0.55);
  const confidentFaces = faceBoxes.filter((f) => f.score >= 0.6);
  const faceCount = faceBoxes.length;
  const nextHasSeenFace = Boolean(hasSeenFace || faceCount >= 1);

  const phones = extractPhoneDetections(objectResult, 0.42);
  let phoneFinding = null;

  if (phones.length > 0) {
    const best = phones[0];
    const pct = Math.round(best.score * 100);
    phoneFinding = {
      kind: "external_device",
      subtype: "mobile_phone_detected",
      label: "Mobile Phone Detected (ML)",
      detail: `Mobile phone detected on camera (${pct}% confidence)`,
      requiredFrames: best.score >= 0.54 ? 1 : 2,
      confidence: best.score,
      boundingBox: best.boundingBox,
    };
  }

  let faceFinding = null;
  if (confidentFaces.length >= 2) {
    faceFinding = {
      kind: "face_violation",
      subtype: "multiple_faces",
      label: "Multiple Faces Detected",
      detail: `${confidentFaces.length} faces visible in camera view`,
      requiredFrames: 2,
      count: confidentFaces.length,
    };
  } else if (faceCount === 0 && hasSeenFace) {
    faceFinding = {
      kind: "face_violation",
      subtype: "face_absent",
      label: "No Face Visible in Camera",
      detail: "Candidate face is absent from camera frame",
      requiredFrames: 4,
      count: 0,
    };
  }

  return {
    faceCount,
    faceBoxes,
    nextHasSeenFace,
    phoneFinding,
    faceFinding,
  };
}

/**
 * Create a client-side MediaPipe Vision scanner combining ObjectDetector ("cell phone")
 * and FaceDetector (single/missing/multiple faces) backed by local WASM and .tflite models.
 */
export function createVisionModelScanner({
  wasmPath = DEFAULT_WASM_PATH,
  faceModelPath = DEFAULT_FACE_MODEL_PATH,
  objectModelPath = DEFAULT_OBJECT_MODEL_PATH,
  doc = typeof document !== "undefined" ? document : null,
  loadVisionModule = () => import("@mediapipe/tasks-vision"),
} = {}) {
  let faceDetector = null;
  let objectDetector = null;
  let offscreenCanvas = null;
  let offscreenCtx = null;
  let initialized = false;
  let failed = false;
  let disposed = false;
  let hasSeenFace = false;

  async function init() {
    if (disposed || initialized || failed) {
      return initialized;
    }
    if (!doc || typeof doc.createElement !== "function") {
      failed = true;
      return false;
    }

    try {
      const visionModule = await loadVisionModule();
      if (disposed) {
        return false;
      }

      const fileset = await visionModule.FilesetResolver.forVisionTasks(wasmPath);
      if (disposed) {
        return false;
      }

      const [createdFace, createdObject] = await Promise.all([
        visionModule.FaceDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: faceModelPath,
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          minDetectionConfidence: 0.55,
        }),
        visionModule.ObjectDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: objectModelPath,
            delegate: "CPU",
          },
          runningMode: "IMAGE",
          scoreThreshold: 0.4,
          maxResults: 6,
          categoryAllowlist: ["cell phone", "person"],
        }),
      ]);

      if (disposed) {
        createdFace?.close?.();
        createdObject?.close?.();
        return false;
      }

      faceDetector = createdFace;
      objectDetector = createdObject;
      offscreenCanvas = doc.createElement("canvas");
      offscreenCanvas.width = DEFAULT_WIDTH;
      offscreenCanvas.height = DEFAULT_HEIGHT;
      offscreenCtx = offscreenCanvas.getContext("2d", {
        willReadFrequently: true,
      });
      initialized = Boolean(faceDetector && objectDetector && offscreenCtx);
      return initialized;
    } catch {
      failed = true;
      return false;
    }
  }

  function scanFrame(videoEl) {
    if (
      disposed ||
      !initialized ||
      !videoEl ||
      !videoEl.videoWidth ||
      !videoEl.videoHeight ||
      (typeof videoEl.readyState === "number" && videoEl.readyState < 2) ||
      !offscreenCtx
    ) {
      return {
        mlActive: initialized && !disposed,
        hasSeenFace,
        faceCount: 0,
        faceBoxes: [],
        phoneFinding: null,
        faceFinding: null,
      };
    }

    try {
      offscreenCtx.drawImage(videoEl, 0, 0, DEFAULT_WIDTH, DEFAULT_HEIGHT);
      const faceResult = faceDetector.detect(offscreenCanvas);
      const objectResult = objectDetector.detect(offscreenCanvas);
      const evaluated = evaluateMlCameraSignals({
        objectResult,
        faceResult,
        hasSeenFace,
      });
      hasSeenFace = evaluated.nextHasSeenFace;
      return {
        mlActive: true,
        hasSeenFace,
        frameWidth: DEFAULT_WIDTH,
        frameHeight: DEFAULT_HEIGHT,
        ...evaluated,
      };
    } catch {
      return {
        mlActive: true,
        hasSeenFace,
        faceCount: 0,
        faceBoxes: [],
        phoneFinding: null,
        faceFinding: null,
      };
    }
  }

  function dispose() {
    disposed = true;
    initialized = false;
    try {
      faceDetector?.close?.();
    } catch {
      // Ignore cleanup errors
    }
    try {
      objectDetector?.close?.();
    } catch {
      // Ignore cleanup errors
    }
    faceDetector = null;
    objectDetector = null;
    offscreenCanvas = null;
    offscreenCtx = null;
  }

  return {
    init,
    scanFrame,
    dispose,
    getStatus: () => ({
      initialized,
      failed,
      hasSeenFace,
    }),
  };
}
