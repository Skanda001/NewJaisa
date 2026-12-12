/**
 * Acquire a single-tab workspace lock using the Web Locks API in queued mode.
 * Releases immediately on cleanup so React StrictMode double mounts in dev never
 * self-block, while a second open tab shows a blocked notice and stays idle.
 */
export function acquireWorkspaceLock(
  sessionId,
  { onAcquired, onBlocked },
  {
    locks = typeof navigator !== "undefined" ? navigator.locks : null,
    blockedNoticeDelayMs = 150,
  } = {}
) {
  if (!locks || typeof locks.request !== "function") {
    onAcquired();
    return () => {};
  }

  let disposed = false;
  let acquired = false;
  let releaseHold = null;
  const abortController =
    typeof AbortController !== "undefined" ? new AbortController() : null;

  const lockName = `proctor-workspace-${sessionId}`;

  const blockedTimer = setTimeout(() => {
    if (!disposed && !acquired) {
      onBlocked?.();
    }
  }, blockedNoticeDelayMs);

  const requestOptions = abortController
    ? { mode: "exclusive", signal: abortController.signal }
    : { mode: "exclusive" };

  locks
    .request(lockName, requestOptions, () => {
      if (disposed) {
        return Promise.resolve();
      }
      acquired = true;
      clearTimeout(blockedTimer);
      onAcquired?.();
      return new Promise((resolve) => {
        releaseHold = resolve;
      });
    })
    .catch((err) => {
      // AbortError is expected when cleanup aborts a queued lock wait.
      if (err?.name !== "AbortError" && !disposed) {
        onBlocked?.();
      }
    });

  return () => {
    disposed = true;
    clearTimeout(blockedTimer);
    if (!acquired && abortController) {
      abortController.abort();
    }
    if (releaseHold) {
      releaseHold();
      releaseHold = null;
    }
  };
}
