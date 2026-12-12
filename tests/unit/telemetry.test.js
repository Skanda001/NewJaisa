import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/client/api.js";
import {
  buildClipboardPayload,
  extractDropLength,
  extractPasteLength,
} from "@/lib/client/clipboard.js";
import { createEventQueue, selectNextBatch } from "@/lib/client/eventQueue.js";
import { createFocusTracker } from "@/lib/client/focusTracker.js";
import { captureSimulatedSnapshot } from "@/lib/client/snapshot.js";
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

  it("UC-03: clipboard and drop helpers record character counts safely and never throw", () => {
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

    expect(extractPasteLength(null)).toBe(0);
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
    expect(buildClipboardPayload("drop", -5)).toEqual({
      source: "drop",
      length: 0,
    });
  });

  it("UC-02: captureSimulatedSnapshot draws a 160x120 JPEG canvas frame and falls back safely", () => {
    const fillText = vi.fn();
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 0,
        font: "",
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        arc: vi.fn(),
        fill: vi.fn(),
        fillText,
      }),
      toDataURL: (mime) =>
        mime === "image/jpeg" ? "data:image/jpeg;base64,/9j/AAAA" : "",
    };

    const url = captureSimulatedSnapshot(1_700_000_000_000, {
      doc: { createElement: () => fakeCanvas },
    });
    expect(fakeCanvas.width).toBe(160);
    expect(fakeCanvas.height).toBe(120);
    expect(fillText).toHaveBeenCalled();
    expect(url).toBe("data:image/jpeg;base64,/9j/AAAA");

    const fallback = captureSimulatedSnapshot(1_700_000_000_000, { doc: null });
    expect(fallback.startsWith("data:image/jpeg;base64,")).toBe(true);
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
