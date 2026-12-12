import { describe, expect, it, vi } from "vitest";
import { ApiError, startSession } from "@/lib/client/api.js";
import {
  createServerClock,
  formatCountdown,
  getRemainingMs,
  getServerNow,
  scheduleDeadlineTimer,
  syncServerClock,
} from "@/lib/client/clock.js";
import { acquireWorkspaceLock } from "@/lib/client/lock.js";
import {
  clearSessionStorage,
  getActiveSession,
  getDraftCode,
  getNextSeq,
  hasActiveOrPendingSession,
  setActiveSession,
  setDraftCode,
} from "@/lib/client/storage.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe("Client clock, storage, lock, and API client", () => {
  it("UC-01 & UC-04: calculates countdown from serverNow + performance.now() and formats rounded up", () => {
    const clock = createServerClock(1_000_000, 100);
    expect(getServerNow(clock, 100)).toBe(1_000_000);
    expect(getServerNow(clock, 5_100)).toBe(1_005_000);

    const synced = syncServerClock(clock, 1_006_000, 5_200);
    expect(getServerNow(synced, 6_200)).toBe(1_007_000);

    expect(formatCountdown(900_000)).toBe("15:00");
    expect(formatCountdown(899_001)).toBe("15:00");
    expect(formatCountdown(899_000)).toBe("14:59");
    expect(formatCountdown(1)).toBe("00:01");
    expect(formatCountdown(0)).toBe("00:00");
    expect(getRemainingMs(1_000_500, 1_001_000)).toBe(0);
  });

  it("UC-04: schedules a one-off deadline timer and cancels cleanly", () => {
    vi.useFakeTimers();
    const clock = createServerClock(10_000, 50);
    const onExpire = vi.fn();

    const cancel = scheduleDeadlineTimer({
      expiresAt: 15_000,
      clock,
      onExpire,
      perfNowFn: () => 1_050, // 1000ms elapsed -> serverNow = 11_000 -> 4000ms remaining
    });

    vi.advanceTimersByTime(3_999);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);

    cancel();
    vi.useRealTimers();
  });

  it("UC-01: manages session storage, per-session draft/seq, and full cleanup", () => {
    const storage = createMemoryStorage();
    expect(hasActiveOrPendingSession(storage)).toBe(false);

    setActiveSession({ sessionId: "s-1", token: "tok-1" }, storage);
    setDraftCode("s-1", "const x = 1;", storage);

    expect(hasActiveOrPendingSession(storage)).toBe(true);
    expect(getActiveSession(storage)).toEqual({
      sessionId: "s-1",
      token: "tok-1",
    });
    expect(getDraftCode("s-1", storage)).toBe("const x = 1;");
    expect(getNextSeq("s-1", storage)).toBe(1);
    expect(getNextSeq("s-1", storage)).toBe(2);

    clearSessionStorage("s-1", storage);
    expect(hasActiveOrPendingSession(storage)).toBe(false);
    expect(getDraftCode("s-1", storage)).toBeNull();
    expect(getNextSeq("s-1", storage)).toBe(1);
  });

  it("UC-01: workspace Web Lock allows strict double-mount re-acquisition and blocks second tab", async () => {
    vi.useFakeTimers();
    const queue = [];
    let held = false;

    const fakeLocks = {
      request(_name, opts, cb) {
        return new Promise((resolve, reject) => {
          const entry = { cb, resolve, reject, aborted: false };
          opts.signal?.addEventListener("abort", () => {
            entry.aborted = true;
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          });

          const tryNext = () => {
            if (held || queue.length === 0) return;
            const next = queue.shift();
            if (next.aborted) {
              tryNext();
              return;
            }
            held = true;
            Promise.resolve(next.cb()).finally(() => {
              held = false;
              next.resolve();
              tryNext();
            });
          };

          queue.push(entry);
          tryNext();
        });
      },
    };

    // Simulate React StrictMode mount 1 -> cleanup -> mount 2.
    const onAcquired1 = vi.fn();
    const onBlocked1 = vi.fn();
    const release1 = acquireWorkspaceLock(
      "s1",
      { onAcquired: onAcquired1, onBlocked: onBlocked1 },
      { locks: fakeLocks }
    );
    expect(onAcquired1).toHaveBeenCalledTimes(1);
    release1();
    await Promise.resolve();

    const onAcquired2 = vi.fn();
    const onBlocked2 = vi.fn();
    const release2 = acquireWorkspaceLock(
      "s1",
      { onAcquired: onAcquired2, onBlocked: onBlocked2 },
      { locks: fakeLocks }
    );
    await Promise.resolve();
    expect(onAcquired2).toHaveBeenCalledTimes(1);
    expect(onBlocked2).not.toHaveBeenCalled();

    // Second tab while lock is held shows blocked notice after delay.
    const onAcquiredTab2 = vi.fn();
    const onBlockedTab2 = vi.fn();
    const releaseTab2 = acquireWorkspaceLock(
      "s1",
      { onAcquired: onAcquiredTab2, onBlocked: onBlockedTab2 },
      { locks: fakeLocks, blockedNoticeDelayMs: 100 }
    );

    vi.advanceTimersByTime(120);
    expect(onBlockedTab2).toHaveBeenCalledTimes(1);
    expect(onAcquiredTab2).not.toHaveBeenCalled();

    // Releasing Tab 1 allows Tab 2 to acquire automatically.
    release2();
    await Promise.resolve();
    await Promise.resolve();
    expect(onAcquiredTab2).toHaveBeenCalledTimes(1);

    releaseTab2();
    vi.useRealTimers();
  });

  it("UC-01: API client maps network failures and HTTP errors to ApiError", async () => {
    const netFail = async () => {
      throw new TypeError("Failed to fetch");
    };
    await expect(
      startSession(
        { name: "A", email: "a@b.com", consent: true },
        { fetchFn: netFail }
      )
    ).rejects.toMatchObject({
      isNetwork: true,
      status: 0,
    });

    const conflictFetch = async () =>
      new Response(
        JSON.stringify({
          error: { code: "DUPLICATE_EMAIL", message: "Already started" },
        }),
        { status: 409 }
      );
    await expect(
      startSession(
        { name: "A", email: "a@b.com", consent: true },
        { fetchFn: conflictFetch }
      )
    ).rejects.toBeInstanceOf(ApiError);
  });
});
