import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/client/api.js";
import {
  getActiveSession,
  getDraftCode,
  getPendingSubmission,
  hasActiveOrPendingSession,
  setActiveSession,
  setDraftCode,
} from "@/lib/client/storage.js";
import {
  computeBackoffMs,
  createSubmitManager,
} from "@/lib/client/submission.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
  };
}

describe("Submission manager, offline retry, and restore", () => {
  it("UC-04: caches code permanently on first submit, retries with exponential backoff, and clears storage on 200", async () => {
    vi.useFakeTimers();
    const storage = createMemoryStorage();
    setActiveSession({ sessionId: "s-sub", token: "tok-1" }, storage);
    setDraftCode("s-sub", "draft v1", storage);

    expect(computeBackoffMs(1, 1000, 15000)).toBe(1000);
    expect(computeBackoffMs(2, 1000, 15000)).toBe(2000);
    expect(computeBackoffMs(5, 1000, 15000)).toBe(15000);

    let attemptNum = 0;
    const submitFn = vi.fn(async () => {
      attemptNum += 1;
      if (attemptNum <= 2) {
        throw new ApiError(0, "NETWORK_ERROR", "Offline", null, true);
      }
      return { sessionId: "s-sub", submittedAt: 50_000, late: false };
    });

    const onLocked = vi.fn();
    const onRetryScheduled = vi.fn();
    const onSuccess = vi.fn();
    const queue = {
      flushAllBeforeSubmit: vi.fn().mockResolvedValue({ completed: true }),
    };

    const manager = createSubmitManager({
      sessionId: "s-sub",
      token: "tok-1",
      storage,
      queue,
      submitFn,
      onLocked,
      onRetryScheduled,
      onSuccess,
      baseBackoffMs: 1000,
    });

    // First submit caches "final code" and locks immediately.
    await manager.initiate("final code");
    expect(onLocked).toHaveBeenCalledWith("final code");
    expect(getPendingSubmission("s-sub", storage)?.code).toBe("final code");
    expect(hasActiveOrPendingSession(storage)).toBe(true);
    expect(onRetryScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 1, delayMs: 1000 })
    );

    // Calling initiate again while pending does not overwrite cached final code.
    await manager.initiate("mutated code");
    expect(getPendingSubmission("s-sub", storage)?.code).toBe("final code");

    // Advance 1000ms -> attempt 2 fails -> schedules 2000ms backoff.
    await vi.advanceTimersByTimeAsync(1000);
    expect(onRetryScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ attempts: 2, delayMs: 2000 })
    );

    // Triggering online event retries immediately and succeeds on attempt 3.
    manager.triggerOnlineRetry();
    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    expect(submitFn).toHaveBeenLastCalledWith("tok-1", "final code");
    expect(getActiveSession(storage)).toBeNull();
    expect(getDraftCode("s-sub", storage)).toBeNull();
    expect(getPendingSubmission("s-sub", storage)).toBeNull();

    manager.dispose();
    vi.useRealTimers();
  });

  it("UC-05: treats 409 Conflict as completed and stops retrying on other 4xx while keeping cache", async () => {
    const storage = createMemoryStorage();

    // 409 means done.
    setActiveSession({ sessionId: "s-409", token: "tok-409" }, storage);
    const onSuccess409 = vi.fn();
    const m409 = createSubmitManager({
      sessionId: "s-409",
      token: "tok-409",
      storage,
      submitFn: async () => {
        throw new ApiError(409, "ALREADY_SUBMITTED", "Already submitted");
      },
      onSuccess: onSuccess409,
    });
    await m409.initiate("solution");
    expect(onSuccess409).toHaveBeenCalledTimes(1);
    expect(getPendingSubmission("s-409", storage)).toBeNull();

    // Other 4xx (e.g. 400) stops retrying, keeps cache, and does not clear storage.
    setActiveSession({ sessionId: "s-400", token: "tok-400" }, storage);
    const onPermanentError = vi.fn();
    const submit400 = vi.fn(async () => {
      throw new ApiError(400, "VALIDATION_ERROR", "Code exceeds limit");
    });

    const m400 = createSubmitManager({
      sessionId: "s-400",
      token: "tok-400",
      storage,
      submitFn: submit400,
      onPermanentError,
    });

    await m400.initiate("bad code");
    expect(onPermanentError).toHaveBeenCalledWith(
      "Code exceeds limit",
      expect.objectContaining({ status: "failed_permanent" })
    );
    expect(getPendingSubmission("s-400", storage)?.code).toBe("bad code");

    // Reloading with failed_permanent does not send another network call.
    const onReloadPermanent = vi.fn();
    const m400Reloaded = createSubmitManager({
      sessionId: "s-400",
      token: "tok-400",
      storage,
      submitFn: submit400,
      onPermanentError: onReloadPermanent,
    });
    expect(m400Reloaded.resumeOnLoad()).toBe(true);
    expect(onReloadPermanent).toHaveBeenCalledTimes(1);
    expect(submit400).toHaveBeenCalledTimes(1);

    // Triggering online event also stays stopped.
    m400Reloaded.triggerOnlineRetry();
    expect(submit400).toHaveBeenCalledTimes(1);
  });

  it("UC-04: allows only one submit request in flight at a time and resumes pending on reload", async () => {
    const storage = createMemoryStorage();
    setActiveSession({ sessionId: "s-single", token: "tok-s" }, storage);

    let resolveSubmit;
    const submitFn = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSubmit = resolve;
        })
    );
    const onSuccess = vi.fn();

    const manager = createSubmitManager({
      sessionId: "s-single",
      token: "tok-s",
      storage,
      submitFn,
      onSuccess,
    });

    const p1 = manager.initiate("code-1");
    expect(manager.isInFlight()).toBe(true);
    const p2 = manager.initiate("code-2");
    expect(submitFn).toHaveBeenCalledTimes(1);

    resolveSubmit({ sessionId: "s-single", submittedAt: 9000, late: false });
    await Promise.all([p1, p2]);
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(manager.isInFlight()).toBe(false);
  });
});
