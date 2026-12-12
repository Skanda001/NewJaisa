import { getAwayState, setAwayState } from "./storage.js";

export function detectNavigationType(perfObj = typeof performance !== "undefined" ? performance : null) {
  try {
    const entries = perfObj?.getEntriesByType?.("navigation");
    if (Array.isArray(entries) && entries.length > 0 && entries[0]?.type) {
      return entries[0].type;
    }
    if (perfObj?.navigation?.type === 1) {
      return "reload";
    }
  } catch {
    // Fall through to default
  }
  return "navigate";
}

/**
 * Framework-free focus/visibility state machine that guarantees strictly
 * alternating integrity_blur and integrity_focus events across rapid events,
 * page reloads, and navigation away/return.
 */
export function createFocusTracker({
  sessionId,
  getTimestamp,
  emitEvent,
  storage,
  getNavigationType = detectNavigationType,
  getVisibilityState = () =>
    typeof document !== "undefined" ? document.visibilityState : "visible",
}) {
  const initial = getAwayState(sessionId, storage);
  let isAway = initial.isAway;
  let ignoreAfterPagehide = false;
  let stopped = false;

  function persistState(leavingTime = null) {
    setAwayState(sessionId, { isAway, leavingTime }, storage);
  }

  function restoreOnLoad() {
    if (stopped) {
      return;
    }
    const saved = getAwayState(sessionId, storage);
    if (saved.leavingTime === null) {
      return;
    }

    const navType = getNavigationType();
    const now = getTimestamp();

    if (saved.isAway) {
      isAway = false;
      persistState(null);
      emitEvent("integrity_focus", { source: "restore" }, now);
      return;
    }

    if (navType === "reload") {
      isAway = false;
      persistState(null);
      return;
    }

    isAway = false;
    persistState(null);
    emitEvent("integrity_blur", { source: "navigation" }, saved.leavingTime);
    emitEvent("integrity_focus", { source: "navigation" }, now);
  }

  function handleAway(source = "window") {
    if (stopped || ignoreAfterPagehide || isAway) {
      return;
    }
    isAway = true;
    persistState(null);
    emitEvent("integrity_blur", { source }, getTimestamp());
  }

  function handleReturn(source = "window") {
    if (stopped || ignoreAfterPagehide || !isAway) {
      return;
    }
    if (getVisibilityState() === "hidden") {
      return;
    }
    isAway = false;
    persistState(null);
    emitEvent("integrity_focus", { source }, getTimestamp());
  }

  function handleVisibilityChange() {
    if (stopped || ignoreAfterPagehide) {
      return;
    }
    if (getVisibilityState() === "hidden") {
      handleAway("visibility");
    } else {
      handleReturn("visibility");
    }
  }

  function handlePageHide() {
    if (stopped) {
      return;
    }
    ignoreAfterPagehide = true;
    persistState(getTimestamp());
  }

  function handlePageShow(event) {
    if (stopped) {
      return;
    }
    if (ignoreAfterPagehide || event?.persisted) {
      ignoreAfterPagehide = false;
      restoreOnLoad();
    }
  }

  function stop() {
    stopped = true;
  }

  return {
    restoreOnLoad,
    handleAway,
    handleReturn,
    handleVisibilityChange,
    handlePageHide,
    handlePageShow,
    stop,
    getState: () => ({ isAway, ignoreAfterPagehide, stopped }),
  };
}
