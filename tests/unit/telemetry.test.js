import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/client/api.js";
import {
  computeAudioMetrics,
  createNoiseDetector,
  requestMicrophoneStream,
  stopMediaStream,
} from "@/lib/client/audioMonitor.js";
import {
  buildClipboardPayload,
  extractCopyLength,
  extractDropLength,
  extractPasteLength,
} from "@/lib/client/clipboard.js";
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

  it("UC-02: requestMicrophoneStream requests audio-only permissions and stopMediaStream stops tracks", async () => {
    const unsupported = await requestMicrophoneStream({ mediaDevices: null });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.code).toBe("MEDIA_UNSUPPORTED");

    const denied = await requestMicrophoneStream({
      mediaDevices: {
        getUserMedia: async () => {
          const err = new Error("Denied");
          err.name = "NotAllowedError";
          throw err;
        },
      },
    });
    expect(denied.ok).toBe(false);
    expect(denied.code).toBe("NotAllowedError");

    const stopEmpty = vi.fn();
    const emptyAudio = await requestMicrophoneStream({
      mediaDevices: {
        getUserMedia: async () => ({
          getAudioTracks: () => [],
          getTracks: () => [{ stop: stopEmpty }],
        }),
      },
    });
    expect(emptyAudio.ok).toBe(false);
    expect(emptyAudio.code).toBe("MISSING_AUDIO_TRACK");
    expect(stopEmpty).toHaveBeenCalledTimes(1);

    const stopAudio = vi.fn();
    const fakeStream = {
      getAudioTracks: () => [{ stop: stopAudio }],
      getTracks: () => [{ stop: stopAudio }],
    };
    const getUserMedia = vi.fn(async () => fakeStream);
    const granted = await requestMicrophoneStream({
      mediaDevices: { getUserMedia },
    });
    expect(granted.ok).toBe(true);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    stopMediaStream(granted.stream);
    expect(stopAudio).toHaveBeenCalledTimes(1);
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
});
