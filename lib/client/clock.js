/**
 * Create a server-synced clock anchored to performance.now() so system clock
 * adjustments cannot skew countdowns or telemetry timestamps.
 */
export function createServerClock(
  serverNow,
  perfNow = typeof performance !== "undefined" ? performance.now() : 0
) {
  return {
    serverNow: Number(serverNow),
    anchorPerfNow: Number(perfNow),
  };
}

/**
 * Re-anchor the clock to a freshly received server timestamp.
 */
export function syncServerClock(
  clock,
  serverNow,
  perfNow = typeof performance !== "undefined" ? performance.now() : 0
) {
  if (!Number.isFinite(serverNow)) {
    return clock;
  }
  return {
    serverNow: Number(serverNow),
    anchorPerfNow: Number(perfNow),
  };
}

/**
 * Compute current estimated server time in epoch ms.
 */
export function getServerNow(
  clock,
  perfNow = typeof performance !== "undefined" ? performance.now() : 0
) {
  if (!clock) {
    return Date.now();
  }
  const elapsed = Math.max(0, Number(perfNow) - clock.anchorPerfNow);
  return Math.round(clock.serverNow + elapsed);
}

/**
 * Compute remaining milliseconds until expiresAt.
 */
export function getRemainingMs(expiresAt, currentServerNow) {
  if (!Number.isFinite(expiresAt) || !Number.isFinite(currentServerNow)) {
    return 0;
  }
  return Math.max(0, expiresAt - currentServerNow);
}

/**
 * Format remaining milliseconds rounded UP to whole seconds as mm:ss (e.g., 900_000 -> "15:00").
 */
export function formatCountdown(remainingMs) {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Schedule a one-off timeout to fire at the exact server deadline, unaffected by
 * interval throttling in hidden tabs. Returns a cancel function.
 */
export function scheduleDeadlineTimer({
  expiresAt,
  clock,
  onExpire,
  perfNowFn = () => performance.now(),
  setTimeoutFn = (fn, ms) => setTimeout(fn, ms),
  clearTimeoutFn = (id) => clearTimeout(id),
}) {
  const current = getServerNow(clock, perfNowFn());
  const delayMs = getRemainingMs(expiresAt, current);

  if (delayMs === 0) {
    const id = setTimeoutFn(() => onExpire(), 0);
    return () => clearTimeoutFn(id);
  }

  const id = setTimeoutFn(() => onExpire(), delayMs);
  return () => clearTimeoutFn(id);
}
