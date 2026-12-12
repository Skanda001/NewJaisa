import { ApiError, submitAssessment } from "./api.js";
import {
  clearSessionStorage,
  getPendingSubmission,
  setPendingSubmission,
} from "./storage.js";

export function computeBackoffMs(attempt, baseMs = 1000, maxMs = 15_000) {
  return Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
}

/**
 * Coordinates single-flight assessment submission, pre-submit telemetry flushing,
 * persistent local fallback caching, exponential backoff on transient errors,
 * and permanent halt on non-409 4xx errors.
 */
export function createSubmitManager({
  sessionId,
  token,
  storage,
  queue,
  submitFn = submitAssessment,
  onLocked,
  onBeforeAttempt,
  onRetryScheduled,
  onPermanentError,
  onSuccess,
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
  baseBackoffMs = 1000,
  maxBackoffMs = 15_000,
}) {
  let inFlight = null;
  let retryTimerId = null;
  let disposed = false;
  let finished = false;

  function clearRetryTimer() {
    if (retryTimerId !== null) {
      clearTimeoutFn(retryTimerId);
      retryTimerId = null;
    }
  }

  async function attemptOnce() {
    if (disposed || finished) {
      return null;
    }
    if (inFlight) {
      return inFlight;
    }

    const currentPending = getPendingSubmission(sessionId, storage);
    if (!currentPending || currentPending.status === "failed_permanent") {
      return null;
    }

    clearRetryTimer();
    onLocked?.(currentPending.code);
    onBeforeAttempt?.(currentPending);

    inFlight = (async () => {
      try {
        if (queue) {
          await queue.flushAllBeforeSubmit({ maxAttempts: 3 });
        }

        const result = await submitFn(token, currentPending.code, {
          ...(currentPending.language
            ? { language: currentPending.language }
            : {}),
          ...(currentPending.testSummary
            ? { testSummary: currentPending.testSummary }
            : {}),
        });
        finished = true;
        clearRetryTimer();
        clearSessionStorage(sessionId, storage);
        onSuccess?.(result);
        return { ok: true, result };
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          finished = true;
          clearRetryTimer();
          clearSessionStorage(sessionId, storage);
          const result = {
            sessionId,
            submittedAt: Date.now(),
            late: false,
            status: "Submitted",
          };
          onSuccess?.(result);
          return { ok: true, result, conflict: true };
        }

        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          clearRetryTimer();
          const failedState = {
            ...currentPending,
            status: "failed_permanent",
            errorStatus: err.status,
            errorMessage:
              err.message ||
              `Submission rejected by server (${err.status}). Your cached solution is preserved.`,
          };
          setPendingSubmission(sessionId, failedState, storage);
          onPermanentError?.(failedState.errorMessage, failedState);
          return { ok: false, permanent: true, status: err.status };
        }

        const attempts = (currentPending.attempts ?? 0) + 1;
        const delayMs = computeBackoffMs(attempts, baseBackoffMs, maxBackoffMs);
        const errorMessage =
          err?.message || "Network error while submitting assessment.";
        const retryState = {
          ...currentPending,
          status: "pending",
          attempts,
          lastError: errorMessage,
        };
        setPendingSubmission(sessionId, retryState, storage);

        if (!disposed) {
          retryTimerId = setTimeoutFn(() => {
            retryTimerId = null;
            attemptOnce();
          }, delayMs);
        }

        onRetryScheduled?.({
          attempts,
          delayMs,
          message: errorMessage,
          state: retryState,
        });
        return { ok: false, retryScheduled: true, attempts, delayMs };
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  }

  function initiate(code, testSummary = null, language = null) {
    if (disposed || finished) {
      return null;
    }

    const existing = getPendingSubmission(sessionId, storage);
    if (existing) {
      onLocked?.(existing.code);
      if (existing.status === "failed_permanent") {
        onPermanentError?.(existing.errorMessage, existing);
        return null;
      }
      return attemptOnce();
    }

    const initialPending = {
      code,
      ...(language ? { language } : {}),
      ...(testSummary ? { testSummary } : {}),
      lockedAt: Date.now(),
      status: "pending",
      attempts: 0,
      lastError: "",
    };
    setPendingSubmission(sessionId, initialPending, storage);
    onLocked?.(code);
    return attemptOnce();
  }

  function resumeOnLoad() {
    const existing = getPendingSubmission(sessionId, storage);
    if (!existing) {
      return false;
    }
    onLocked?.(existing.code);
    if (existing.status === "failed_permanent") {
      onPermanentError?.(existing.errorMessage, existing);
      return true;
    }
    attemptOnce();
    return true;
  }

  function triggerOnlineRetry() {
    if (disposed || finished) {
      return;
    }
    const existing = getPendingSubmission(sessionId, storage);
    if (existing && existing.status === "pending") {
      attemptOnce();
    }
  }

  function dispose() {
    disposed = true;
    clearRetryTimer();
  }

  return {
    initiate,
    resumeOnLoad,
    triggerOnlineRetry,
    dispose,
    isInFlight: () => Boolean(inFlight),
  };
}
