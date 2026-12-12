import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/client/api.js";
import {
  computeAudioMetrics,
  createNoiseDetector,
} from "@/lib/client/audioMonitor.js";
import {
  analyzeFrameLuminance,
  captureProofSnapshot,
  computeFrameGrid,
  computeRichFrameGrid,
  detectMobilePhoneInRichGrid,
  evaluateCameraGridAnomaly,
  probeVideoFrameBlocked,
  requestCameraAndMicStream,
  stopMediaStream,
} from "@/lib/client/cameraMonitor.js";
import {
  checkExtendedDisplay,
  classifyMediaDevices,
  createExternalDeviceMonitor,
  diffConnectedDevices,
} from "@/lib/client/deviceMonitor.js";
import {
  buildClipboardPayload,
  extractCopyLength,
  extractDropLength,
  extractPasteLength,
} from "@/lib/client/clipboard.js";
import {
  createVisionModelScanner,
  evaluateMlCameraSignals,
  extractFaceBoxes,
  extractPhoneDetections,
} from "@/lib/client/visionModels.js";
import { createEventQueue, selectNextBatch } from "@/lib/client/eventQueue.js";
import { createFocusTracker } from "@/lib/client/focusTracker.js";
import { getAwayState } from "@/lib/client/storage.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe("Client telemetry modules", () => {
  it("UC-02: focusTracker alternates blur/focus strictly under rapid switching", () => {
    const storage = createMemoryStorage();
    let now = 10_000;
    let visibility = "visible";
    const emitted = [];

    const tracker = createFocusTracker({
      sessionId: "s-1",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => emitted.push({ type, payload, ts }),
      storage,
      getVisibilityState: () => visibility,
      getNavigationType: () => "navigate",
    });

    // Duplicate focus before blur is ignored.
    tracker.handleReturn("focus");
    expect(emitted).toEqual([]);

    // Rapid blur + visibility hidden + second blur emits only one blur.
    now = 11_000;
    visibility = "hidden";
    tracker.handleAway("blur");
    tracker.handleVisibilityChange();
    tracker.handleAway("blur");

    // Focus while visibility is still hidden is ignored.
    now = 11_500;
    tracker.handleReturn("focus");
    expect(emitted).toHaveLength(1);

    // Visibility returns to visible -> emits one focus, extra focus ignored.
    now = 12_000;
    visibility = "visible";
    tracker.handleVisibilityChange();
    tracker.handleReturn("focus");

    expect(emitted.map((e) => [e.type, e.ts])).toEqual([
      ["integrity_blur", 11_000],
      ["integrity_focus", 12_000],
    ]);
  });

  it("UC-02: focusTracker handles pagehide, reload (no blur), navigation away (blur+focus), and already-away reload (focus only)", () => {
    const storage = createMemoryStorage();
    let now = 20_000;
    let visibility = "visible";
    const emitted = [];

    // 1. Page reload while focused -> records nothing.
    const t1 = createFocusTracker({
      sessionId: "s-reload",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => emitted.push({ type, payload, ts }),
      storage,
      getVisibilityState: () => visibility,
      getNavigationType: () => "reload",
    });
    t1.handlePageHide();
    // Following visibilitychange after pagehide must be ignored.
    visibility = "hidden";
    t1.handleVisibilityChange();
    expect(emitted).toEqual([]);

    now = 22_000;
    visibility = "visible";
    const t2 = createFocusTracker({
      sessionId: "s-reload",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => emitted.push({ type, payload, ts }),
      storage,
      getVisibilityState: () => visibility,
      getNavigationType: () => "reload",
    });
    t2.restoreOnLoad();
    expect(emitted).toEqual([]);
    expect(getAwayState("s-reload", storage).leavingTime).toBeNull();

    // 2. Navigate away and come back -> blur at leavingTime + focus at return.
    const navEmitted = [];
    now = 30_000;
    const tNav1 = createFocusTracker({
      sessionId: "s-nav",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => navEmitted.push({ type, payload, ts }),
      storage,
      getNavigationType: () => "navigate",
    });
    tNav1.handlePageHide();

    now = 35_000;
    const tNav2 = createFocusTracker({
      sessionId: "s-nav",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => navEmitted.push({ type, payload, ts }),
      storage,
      getNavigationType: () => "navigate",
    });
    tNav2.restoreOnLoad();
    expect(navEmitted.map((e) => [e.type, e.ts])).toEqual([
      ["integrity_blur", 30_000],
      ["integrity_focus", 35_000],
    ]);

    // 3. Reload while already away -> records only focus at return.
    const awayEmitted = [];
    now = 40_000;
    const tAway1 = createFocusTracker({
      sessionId: "s-away",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => awayEmitted.push({ type, payload, ts }),
      storage,
      getNavigationType: () => "reload",
    });
    tAway1.handleAway("blur");
    now = 41_000;
    tAway1.handlePageHide();

    now = 44_000;
    const tAway2 = createFocusTracker({
      sessionId: "s-away",
      getTimestamp: () => now,
      emitEvent: (type, payload, ts) => awayEmitted.push({ type, payload, ts }),
      storage,
      getNavigationType: () => "reload",
    });
    tAway2.restoreOnLoad();
    expect(awayEmitted.map((e) => [e.type, e.ts])).toEqual([
      ["integrity_blur", 40_000],
      ["integrity_focus", 44_000],
    ]);
  });

  it("UC-03: clipboard copy, paste, and drop helpers record character counts safely and never throw", () => {
    expect(
      extractPasteLength({
        clipboardData: { getData: () => "const a = 1;" },
      })
    ).toBe(12);
    expect(
      extractDropLength({
        dataTransfer: { getData: () => "dropped" },
      })
    ).toBe(7);
    expect(
      extractCopyLength({
        target: { selectionStart: 2, selectionEnd: 15 },
      })
    ).toBe(13);

    expect(extractPasteLength(null)).toBe(0);
    expect(extractCopyLength(null, null)).toBe(0);
    expect(
      extractPasteLength({
        clipboardData: {
          getData: () => {
            throw new Error("denied");
          },
        },
      })
    ).toBe(0);
    expect(
      extractDropLength({
        dataTransfer: { getData: () => "" },
      })
    ).toBe(0);

    expect(buildClipboardPayload("paste", 101)).toEqual({
      source: "paste",
      length: 101,
    });
    expect(buildClipboardPayload("copy", 42)).toEqual({
      source: "copy",
      length: 42,
    });
    expect(buildClipboardPayload("cut", 15)).toEqual({
      source: "cut",
      length: 15,
    });
    expect(buildClipboardPayload("drop", -5)).toEqual({
      source: "drop",
      length: 0,
    });
  });

  it("UC-02: cameraMonitor validates camera permissions, detects blocked lenses, and captures violation proofs silently", async () => {
    const unsupported = await requestCameraAndMicStream({ mediaDevices: null });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.code).toBe("MEDIA_UNSUPPORTED");

    const denied = await requestCameraAndMicStream({
      mediaDevices: {
        getUserMedia: async () => {
          const err = new Error("Denied");
          err.name = "NotAllowedError";
          throw err;
        },
      },
    });
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("PERMISSION_DENIED");

    // Fallback to video-only when microphone hardware is not found.
    const stopVideo = vi.fn();
    const videoOnlyStream = {
      getVideoTracks: () => [{ stop: stopVideo }],
      getAudioTracks: () => [],
      getTracks: () => [{ stop: stopVideo }],
    };
    const getUserMediaFallback = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("No mic"), { name: "NotFoundError" }))
      .mockResolvedValueOnce(videoOnlyStream);

    const videoOnly = await requestCameraAndMicStream({
      mediaDevices: { getUserMedia: getUserMediaFallback },
    });
    expect(videoOnly.ok).toBe(true);
    expect(getUserMediaFallback).toHaveBeenNthCalledWith(1, {
      video: true,
      audio: true,
    });
    expect(getUserMediaFallback).toHaveBeenNthCalledWith(2, { video: true });
    stopMediaStream(videoOnly.stream);
    expect(stopVideo).toHaveBeenCalledTimes(1);

    // Luminance detector flags dark covered lens and passes illuminated frames.
    const darkBytes = new Uint8ClampedArray(16 * 4).fill(2);
    expect(analyzeFrameLuminance(darkBytes).isBlocked).toBe(true);
    const brightBytes = new Uint8ClampedArray(16 * 4).map((_, idx) =>
      idx % 4 === 3 ? 255 : idx % 32 < 16 ? 40 : 180
    );
    expect(analyzeFrameLuminance(brightBytes).isBlocked).toBe(false);

    // Capture silent proof snapshot from live hidden video and fallback gracefully if missing.
    const drawImage = vi.fn();
    const fillText = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 0,
        font: "",
        drawImage,
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        fillText,
        getImageData: () => ({ data: brightBytes }),
      }),
      toDataURL: (mime) =>
        mime === "image/jpeg" ? "data:image/jpeg;base64,/9j/AAAA" : "",
    };

    const proof = captureProofSnapshot({
      videoEl: { videoWidth: 320, videoHeight: 240, readyState: 4 },
      reason: "tab_switch",
      detail: "Switched tab",
      violation: true,
      timestamp: 1_700_000_000_000,
      doc: { createElement: () => fakeCanvas },
    });
    expect(drawImage).toHaveBeenCalled();
    expect(fillText).toHaveBeenCalled();
    expect(proof).toMatchObject({
      dataUrl: "data:image/jpeg;base64,/9j/AAAA",
      source: "webcam",
      violation: true,
      reason: "tab_switch",
      detail: "Switched tab",
      isBlocked: false,
    });

    const unavailableProof = captureProofSnapshot({
      videoEl: null,
      reason: "camera_unavailable",
      detail: "Camera revoked",
      doc: null,
    });
    expect(unavailableProof.source).toBe("unavailable");
    expect(unavailableProof.violation).toBe(true);
    expect(
      unavailableProof.dataUrl.startsWith("data:image/jpeg;base64,")
    ).toBe(true);

    expect(probeVideoFrameBlocked(null).ready).toBe(false);
    const blockedCheck = probeVideoFrameBlocked(
      { videoWidth: 160, videoHeight: 120, readyState: 4 },
      {
        doc: {
          createElement: () => ({
            width: 0,
            height: 0,
            getContext: () => ({
              drawImage: vi.fn(),
              getImageData: () => ({ data: darkBytes }),
            }),
          }),
        },
      }
    );
    expect(blockedCheck.ready).toBe(true);
    expect(blockedCheck.isBlocked).toBe(true);

    // 8x6 spatial camera grid detects bright phone glare and held object occlusions against baseline.
    const baseline = new Array(48).fill(85);
    const calmGrid = evaluateCameraGridAnomaly(
      new Array(48).fill(87),
      baseline,
      { isBlocked: false }
    );
    expect(calmGrid.kind).toBeNull();

    const phoneGlareCells = [...baseline];
    phoneGlareCells[20] = 230;
    phoneGlareCells[21] = 225;
    phoneGlareCells[28] = 220;
    const glareRes = evaluateCameraGridAnomaly(phoneGlareCells, baseline, {
      isBlocked: false,
    });
    expect(glareRes).toMatchObject({
      kind: "external_device",
      subtype: "phone_screen_glare",
    });

    const darkDeviceCells = [...baseline];
    for (let idx = 10; idx < 22; idx++) {
      darkDeviceCells[idx] = 20;
    }
    const objRes = evaluateCameraGridAnomaly(darkDeviceCells, baseline, {
      isBlocked: false,
    });
    expect(objRes).toMatchObject({
      kind: "external_device",
      subtype: "camera_device_object",
    });

    const syntheticRgba = new Uint8ClampedArray(160 * 120 * 4).fill(90);
    const gridOut = computeFrameGrid(syntheticRgba, 160, 120);
    expect(gridOut).toHaveLength(48);

    // 16x12 multi-cue detector catches glowing screens, dark-mode handheld phones,
    // and dark-bezel backlit phones while ignoring warm calm skin drift.
    const richBase = new Array(192).fill(null).map(() => ({
      luma: 120,
      cool: -2,
      edgeX: 2,
      edgeY: 2,
      edge: 2,
    }));

    const calmWarmSkin = richBase.map((c, idx) => {
      const r = Math.floor(idx / 16);
      const col = idx % 16;
      if (r >= 2 && r <= 7 && col >= 5 && col <= 10) {
        return { luma: 150, cool: -24, edgeX: 12, edgeY: 12, edge: 12 };
      }
      return c;
    });
    expect(
      detectMobilePhoneInRichGrid(calmWarmSkin, richBase, { isBlocked: false })
        .kind
    ).toBeNull();

    // Moving head away from an already-white wall or swaying hair must not trigger phone glare or dark phone.
    const whiteWallBase = richBase.map((c, idx) => {
      const col = idx % 16;
      return col >= 9
        ? { luma: 198, cool: 0, edgeX: 3, edgeY: 3, edge: 3 }
        : { luma: 40, cool: 0, edgeX: 4, edgeY: 4, edge: 4 };
    });
    const headSwayedLeft = whiteWallBase.map((c, idx) => {
      const col = idx % 16;
      return col >= 7
        ? { luma: 198, cool: 0, edgeX: 3, edgeY: 3, edge: 3 }
        : c;
    });
    expect(
      detectMobilePhoneInRichGrid(headSwayedLeft, whiteWallBase, {
        isBlocked: false,
      }).kind
    ).toBeNull();

    const litPhoneGrid = richBase.map((c, idx) => {
      const r = Math.floor(idx / 16);
      const col = idx % 16;
      if (r >= 4 && r <= 7 && col >= 6 && col <= 8) {
        return { luma: 215, cool: 12, edgeX: 18, edgeY: 16, edge: 17 };
      }
      return c;
    });
    expect(
      detectMobilePhoneInRichGrid(litPhoneGrid, richBase, { isBlocked: false })
    ).toMatchObject({
      kind: "external_device",
      subtype: "phone_screen_glare",
      requiredFrames: 2,
    });

    const darkPhoneGrid = richBase.map((c, idx) => {
      const r = Math.floor(idx / 16);
      const col = idx % 16;
      if (r >= 4 && r <= 8 && col >= 6 && col <= 8) {
        return { luma: 22, cool: 4, edgeX: 16, edgeY: 18, edge: 17 };
      }
      return c;
    });
    expect(
      detectMobilePhoneInRichGrid(darkPhoneGrid, richBase, { isBlocked: false })
    ).toMatchObject({
      kind: "external_device",
      subtype: "mobile_phone_detected",
    });

    // Self-framed backlit rectangular screen against dark room/jacket bezel even on existing baseline.
    const framedRgba = new Uint8ClampedArray(160 * 120 * 4);
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 160; x++) {
        const idx = (y * 160 + x) * 4;
        const inPhone = x >= 60 && x < 100 && y >= 30 && y < 80;
        framedRgba[idx] = inPhone ? 210 : 35;
        framedRgba[idx + 1] = inPhone ? 220 : 35;
        framedRgba[idx + 2] = inPhone ? 235 : 40;
        framedRgba[idx + 3] = 255;
      }
    }
    const framedGrid = computeRichFrameGrid(framedRgba, 160, 120);
    expect(framedGrid).toHaveLength(192);
    expect(
      detectMobilePhoneInRichGrid(framedGrid, framedGrid, { isBlocked: false })
    ).toMatchObject({
      kind: "external_device",
      subtype: "phone_screen_glare",
    });

    // ML face & mobile phone rules: single face -> clean; >1 face or missing face after appearing -> violation;
    // ObjectDetector "cell phone" -> ML mobile flag; active ML + face mask suppresses dark-body CV false triggers.
    const singleFaceRes = {
      detections: [
        {
          categories: [{ score: 0.92 }],
          boundingBox: { originX: 90, originY: 40, width: 120, height: 140 },
        },
      ],
    };
    expect(extractFaceBoxes(singleFaceRes)).toHaveLength(1);
    const singleMl = evaluateMlCameraSignals({
      faceResult: singleFaceRes,
      objectResult: {
        detections: [
          { categories: [{ categoryName: "person", score: 0.95 }] },
        ],
      },
      hasSeenFace: false,
    });
    expect(singleMl.nextHasSeenFace).toBe(true);
    expect(singleMl.faceFinding).toBeNull();
    expect(singleMl.phoneFinding).toBeNull();

    // Missing face before appearing is clean (fake camera), but missing after appearing triggers face_absent.
    expect(
      evaluateMlCameraSignals({
        faceResult: { detections: [] },
        objectResult: null,
        hasSeenFace: false,
      }).faceFinding
    ).toBeNull();
    expect(
      evaluateMlCameraSignals({
        faceResult: { detections: [] },
        objectResult: null,
        hasSeenFace: true,
      }).faceFinding
    ).toMatchObject({
      kind: "face_violation",
      subtype: "face_absent",
      requiredFrames: 4,
    });

    // Multiple faces detected triggers multiple_faces.
    expect(
      evaluateMlCameraSignals({
        faceResult: {
          detections: [
            {
              categories: [{ score: 0.9 }],
              boundingBox: { originX: 30, originY: 30, width: 70, height: 80 },
            },
            {
              categories: [{ score: 0.85 }],
              boundingBox: { originX: 180, originY: 30, width: 70, height: 80 },
            },
          ],
        },
        hasSeenFace: true,
      }).faceFinding
    ).toMatchObject({
      kind: "face_violation",
      subtype: "multiple_faces",
      count: 2,
    });

    // COCO ObjectDetector "cell phone" triggers high-confidence ML phone detection.
    const mlPhones = extractPhoneDetections({
      detections: [
        {
          categories: [{ categoryName: "cell phone", score: 0.78 }],
          boundingBox: { originX: 100, originY: 100, width: 60, height: 100 },
        },
      ],
    });
    expect(mlPhones).toHaveLength(1);
    expect(
      evaluateMlCameraSignals({
        faceResult: singleFaceRes,
        objectResult: {
          detections: [
            {
              categories: [{ categoryName: "cell phone", score: 0.78 }],
              boundingBox: { originX: 100, originY: 100, width: 60, height: 100 },
            },
          ],
        },
        hasSeenFace: true,
      }).phoneFinding
    ).toMatchObject({
      kind: "external_device",
      subtype: "mobile_phone_detected",
      label: "Mobile Phone Detected (ML)",
      requiredFrames: 1,
    });

    // When ML is active with a detected face, dark-body CV fallback is suppressed completely.
    expect(
      detectMobilePhoneInRichGrid(darkPhoneGrid, richBase, { isBlocked: false }, {
        mlActive: true,
        hasSeenFace: true,
        faceBoxes: singleMl.faceBoxes,
        frameWidth: 320,
        frameHeight: 240,
      }).kind
    ).toBeNull();

    // Lifecycle test for createVisionModelScanner (init, scanFrame, dispose, and graceful failure fallback).
    const closeFace = vi.fn();
    const closeObj = vi.fn();
    const scanner = createVisionModelScanner({
      doc: {
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: vi.fn() }),
        }),
      },
      loadVisionModule: async () => ({
        FilesetResolver: { forVisionTasks: async () => ({ wasm: true }) },
        FaceDetector: {
          createFromOptions: async () => ({
            detect: () => singleFaceRes,
            close: closeFace,
          }),
        },
        ObjectDetector: {
          createFromOptions: async () => ({
            detect: () => ({
              detections: [
                {
                  categories: [{ categoryName: "cell phone", score: 0.88 }],
                  boundingBox: { originX: 20, originY: 20, width: 60, height: 100 },
                },
              ],
            }),
            close: closeObj,
          }),
        },
      }),
    });

    expect(await scanner.init()).toBe(true);
    const frameRes = scanner.scanFrame({
      videoWidth: 320,
      videoHeight: 240,
      readyState: 4,
    });
    expect(frameRes.mlActive).toBe(true);
    expect(frameRes.faceCount).toBe(1);
    expect(frameRes.phoneFinding?.subtype).toBe("mobile_phone_detected");
    scanner.dispose();
    expect(closeFace).toHaveBeenCalledTimes(1);
    expect(closeObj).toHaveBeenCalledTimes(1);

    const failScanner = createVisionModelScanner({ doc: null });
    expect(await failScanner.init()).toBe(false);
    expect(failScanner.getStatus().failed).toBe(true);
  });

  it("UC-02: audioMonitor ignores quiet room baseline and logs sustained background noise with cooldown", () => {
    const quiet = new Uint8Array(64).fill(128);
    expect(computeAudioMetrics(quiet)).toEqual({ level: 0, peakDb: -80 });

    const loud = new Uint8Array(64).map((_, i) => (i % 2 === 0 ? 180 : 76));
    const loudMetrics = computeAudioMetrics(loud);
    expect(loudMetrics.level).toBeGreaterThan(20);
    expect(loudMetrics.peakDb).toBeGreaterThan(-20);

    const detected = [];
    const detector = createNoiseDetector({
      thresholdLevel: 12,
      sustainMs: 1000,
      cooldownMs: 5000,
      onNoiseDetected: (evt) => detected.push(evt),
    });

    // Brief spike < 1000ms resets without firing.
    expect(detector.evaluateSample(loud, 1000)).toBeNull();
    expect(detector.evaluateSample(quiet, 1500)).toBeNull();
    expect(detected).toHaveLength(0);

    // Sustained noise >= 1000ms emits once, then respects cooldown.
    expect(detector.evaluateSample(loud, 2000)).toBeNull();
    const first = detector.evaluateSample(loud, 3100);
    expect(first).toBeTruthy();
    expect(first.durationMs).toBe(1100);
    expect(detected).toHaveLength(1);

    // Within 5000ms cooldown does not re-emit; quiet resets sustain window.
    expect(detector.evaluateSample(loud, 4000)).toBeNull();
    expect(detector.evaluateSample(loud, 5500)).toBeNull();
    expect(detector.evaluateSample(quiet, 6000)).toBeNull();
    expect(detected).toHaveLength(1);

    // After cooldown expires (>= 8100ms), new sustained noise requires sustainMs again.
    expect(detector.evaluateSample(loud, 8200)).toBeNull();
    expect(detector.evaluateSample(loud, 9300)).toBeTruthy();
    expect(detected).toHaveLength(2);
  });

  it("UC-02, UC-03 & UC-04: event queue batches under limit, preserves in-flight enqueues, deduplicates, and stops after 3 failures", async () => {
    const storage = createMemoryStorage();
    let seqCounter = 0;

    // Batch size slicing keeps batches under byte limit.
    const items = [1, 2, 3, 4].map((n) => ({
      clientEventId: `id-${n}`,
      seq: n,
      type: "integrity_blur",
      clientTs: 1000 + n,
      payload: { pad: "x".repeat(120) },
    }));
    const batch = selectNextBatch(items, 350);
    expect(batch.length).toBeGreaterThan(0);
    expect(batch.length).toBeLessThan(items.length);

    let resolveInFlight;
    let callCount = 0;
    const sendBatchFn = vi.fn((_token, events) => {
      callCount += 1;
      if (callCount === 1) {
        return new Promise((resolve) => {
          resolveInFlight = () =>
            resolve({
              accepted: [events[0].clientEventId],
              rejected: [
                { clientEventId: events[1].clientEventId, reason: "tampered" },
              ],
              serverNow: 99_000,
            });
        });
      }
      return Promise.resolve({
        accepted: events.map((e) => e.clientEventId),
        rejected: [],
        serverNow: 100_000,
      });
    });

    const onSync = vi.fn();
    const queue = createEventQueue({
      sessionId: "s-q",
      token: "tok",
      storage,
      sendBatchFn,
      onServerSync: onSync,
      generateId: () => `eid-${++seqCounter}`,
      retryDelayMs: 0,
    });

    queue.enqueue("integrity_blur", { source: "blur" }, 1000);
    queue.enqueue("integrity_focus", { source: "focus" }, 2000);

    // Trigger two flushes concurrently; only one network request must run.
    const flushA = queue.flushOnce();
    const flushB = queue.flushOnce();
    expect(sendBatchFn).toHaveBeenCalledTimes(1);

    // Enqueue a third event while the first flush is in flight.
    queue.enqueue("clipboard_paste", { source: "paste", length: 50 }, 3000);

    resolveInFlight();
    await Promise.all([flushA, flushB]);

    // Events 1 (accepted) and 2 (rejected) were removed; event 3 stayed in queue!
    expect(onSync).toHaveBeenCalledWith(99_000);
    expect(queue.getQueue()).toHaveLength(1);
    expect(queue.getQueue()[0].seq).toBe(3);

    // Recreate queue on same storage (simulating reload): seq continues at 4.
    const queueReloaded = createEventQueue({
      sessionId: "s-q",
      token: "tok",
      storage,
      sendBatchFn,
      generateId: () => `eid-${++seqCounter}`,
      retryDelayMs: 0,
    });
    const fourth = queueReloaded.enqueue("integrity_blur", { source: "blur" }, 4000);
    expect(fourth.seq).toBe(4);

    // Failing 3 times on submit gives up cleanly without throwing.
    const alwaysFail = vi.fn(() =>
      Promise.reject(new ApiError(503, "DOWN", "Unavailable"))
    );
    const failQueue = createEventQueue({
      sessionId: "s-q",
      token: "tok",
      storage,
      sendBatchFn: alwaysFail,
      retryDelayMs: 0,
    });
    const submitFlush = await failQueue.flushAllBeforeSubmit({ maxAttempts: 3 });
    expect(submitFlush).toEqual({
      completed: false,
      gaveUpAfterRetries: true,
    });
    expect(alwaysFail).toHaveBeenCalledTimes(3);
  });

  it("UC-02: deviceMonitor detects extended displays, virtual/external devices, and hot-plugged peripherals", async () => {
    expect(checkExtendedDisplay({ isExtended: false }).extended).toBe(false);
    expect(checkExtendedDisplay({ isExtended: true })).toMatchObject({
      extended: true,
      subtype: "external_display",
    });

    const classified = classifyMediaDevices([
      { deviceId: "f1", kind: "videoinput", label: "Fake Video Capture" },
      { deviceId: "cam-1", kind: "videoinput", label: "Integrated Webcam" },
      { deviceId: "cam-2", kind: "videoinput", label: "OBS Virtual Camera" },
      { deviceId: "mob-1", kind: "videoinput", label: "iPhone Continuity Camera" },
      { deviceId: "aud-1", kind: "audiooutput", label: "AirPods Pro (Bluetooth)" },
    ]);
    expect(classified.map((c) => c.subtype)).toEqual([
      "virtual_driver",
      "mobile_phone_device",
      "external_peripheral",
      "multiple_cameras",
    ]);

    const diff = diffConnectedDevices(
      [{ deviceId: "mic-1", kind: "audioinput", label: "Internal Mic" }],
      [
        { deviceId: "mic-1", kind: "audioinput", label: "Internal Mic" },
        { deviceId: "usb-1", kind: "videoinput", label: "Elgato Cam Link" },
      ]
    );
    expect(diff.added).toHaveLength(1);
    expect(diff.added[0].label).toBe("Elgato Cam Link");

    const screenListeners = new Map();
    const mdListeners = new Map();
    let deviceList = [
      { deviceId: "cam-1", kind: "videoinput", label: "Integrated Webcam" },
    ];
    let now = 1000;
    const detections = [];

    const monitor = createExternalDeviceMonitor({
      win: {
        screen: {
          isExtended: true,
          addEventListener: (ev, fn) => screenListeners.set(ev, fn),
          removeEventListener: (ev) => screenListeners.delete(ev),
        },
      },
      nav: {
        mediaDevices: {
          enumerateDevices: async () => deviceList,
          addEventListener: (ev, fn) => mdListeners.set(ev, fn),
          removeEventListener: (ev) => mdListeners.delete(ev),
        },
      },
      onExternalDevice: (evt) => detections.push(evt),
      cooldownMs: 10_000,
      nowFn: () => now,
    });

    await monitor.start();
    expect(detections.map((d) => d.subtype)).toEqual(["external_display"]);

    // Hot-plugging external USB headset triggers device_hotplug without duplicate peripheral alert.
    now = 3000;
    deviceList = [
      ...deviceList,
      { deviceId: "usb-bt-1", kind: "audioinput", label: "Sony WH-1000XM5 (Bluetooth)" },
    ];
    await mdListeners.get("devicechange")?.();
    // Wait microtask queue for async enumerateDevices in listener.
    await new Promise((r) => setTimeout(r, 0));

    expect(detections.map((d) => d.subtype)).toEqual([
      "external_display",
      "device_hotplug",
    ]);

    monitor.stop();
    expect(screenListeners.size).toBe(0);
    expect(mdListeners.size).toBe(0);
  });
});
