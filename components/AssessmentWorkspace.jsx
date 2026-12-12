"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import CodeEditor from "@/components/CodeEditor.jsx";
import {
  ApiError,
  fetchSessionMe,
  submitAssessment,
} from "@/lib/client/api.js";
import {
  buildClipboardPayload,
  extractDropLength,
  extractPasteLength,
} from "@/lib/client/clipboard.js";
import {
  createServerClock,
  formatCountdown,
  getRemainingMs,
  getServerNow,
  scheduleDeadlineTimer,
  syncServerClock,
} from "@/lib/client/clock.js";
import { createEventQueue } from "@/lib/client/eventQueue.js";
import { createFocusTracker } from "@/lib/client/focusTracker.js";
import { acquireWorkspaceLock } from "@/lib/client/lock.js";
import { captureSimulatedSnapshot } from "@/lib/client/snapshot.js";
import {
  clearLastCompleted,
  clearSessionStorage,
  getActiveSession,
  getDraftCode,
  getLastCompleted,
  setActiveSession,
  setDraftCode,
  setLastCompleted,
} from "@/lib/client/storage.js";
import { ASSESSMENT_QUESTION, STARTER_CODE } from "@/lib/services/constants.js";
import styles from "./AssessmentWorkspace.module.css";

const SNAPSHOT_INTERVAL_MS = 30_000;
const FLUSH_INTERVAL_MS = 4_000;

export default function AssessmentWorkspace() {
  const router = useRouter();
  const [phase, setPhase] = useState("loading"); // loading | blocked | active | submitted
  const [session, setSession] = useState(null);
  const [code, setCode] = useState(STARTER_CODE);
  const [countdown, setCountdown] = useState("15:00");
  const [remainingMs, setRemainingMs] = useState(900_000);
  const [locked, setLocked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitAlert, setSubmitAlert] = useState("");
  const [receipt, setReceipt] = useState(null);
  const [latestSnapshotUrl, setLatestSnapshotUrl] = useState("");

  const clockRef = useRef(null);
  const codeRef = useRef(code);
  const submitInFlightRef = useRef(false);
  const deadlineCancelRef = useRef(null);
  const queueRef = useRef(null);
  const trackerRef = useRef(null);
  const telemetryTimersRef = useRef({ snapshot: null, flush: null });

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const stopTelemetry = useCallback(() => {
    trackerRef.current?.stop();
    if (telemetryTimersRef.current.snapshot) {
      clearInterval(telemetryTimersRef.current.snapshot);
      telemetryTimersRef.current.snapshot = null;
    }
    if (telemetryTimersRef.current.flush) {
      clearInterval(telemetryTimersRef.current.flush);
      telemetryTimersRef.current.flush = null;
    }
  }, []);

  const finishSubmission = useCallback(
    (sessionId, result) => {
      stopTelemetry();
      clearSessionStorage(sessionId);
      const completed = {
        submittedAt: result.submittedAt ?? Date.now(),
        late: Boolean(result.late),
      };
      setLastCompleted(completed);
      setReceipt(completed);
      setPhase("submitted");
    },
    [stopTelemetry]
  );

  const performSubmit = useCallback(
    async (targetSession) => {
      if (!targetSession || submitInFlightRef.current) {
        return;
      }
      submitInFlightRef.current = true;
      setLocked(true);
      setSubmitting(true);
      setSubmitAlert("");
      stopTelemetry();

      try {
        await queueRef.current?.flushAllBeforeSubmit({ maxAttempts: 3 });
        const result = await submitAssessment(
          targetSession.token,
          codeRef.current
        );
        finishSubmission(targetSession.sessionId, result);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          finishSubmission(targetSession.sessionId, {
            submittedAt: Date.now(),
            late: false,
          });
          return;
        }
        setSubmitAlert(
          err?.message || "Submission failed. Please retry submitting."
        );
      } finally {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [finishSubmission, stopTelemetry]
  );

  // Restore session on mount and enforce single-tab lock.
  useEffect(() => {
    let cancelled = false;
    let releaseLock = null;

    async function initialize() {
      const stored = getActiveSession();
      if (!stored?.token || !stored?.sessionId) {
        const completed = getLastCompleted();
        if (completed) {
          setReceipt(completed);
          setPhase("submitted");
        } else {
          router.replace("/");
        }
        return;
      }

      let resolvedSession = stored;
      try {
        const me = await fetchSessionMe(stored.token);
        if (cancelled) {
          return;
        }
        if (me.status === "Submitted" || me.submittedAt !== null) {
          clearSessionStorage(stored.sessionId);
          const completed = {
            submittedAt: me.submittedAt,
            late: Boolean(me.late),
          };
          setLastCompleted(completed);
          setReceipt(completed);
          setPhase("submitted");
          return;
        }

        resolvedSession = {
          ...stored,
          startedAt: me.startedAt,
          expiresAt: me.expiresAt,
          serverNow: me.serverNow,
          question: me.question ?? stored.question ?? ASSESSMENT_QUESTION,
        };
        setActiveSession(resolvedSession);
        clockRef.current = createServerClock(me.serverNow);
      } catch (err) {
        if (cancelled) {
          return;
        }
        if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
          clearSessionStorage(stored.sessionId);
          clearLastCompleted();
          router.replace("/");
          return;
        }
        clockRef.current = createServerClock(stored.serverNow ?? Date.now());
      }

      const savedDraft = getDraftCode(resolvedSession.sessionId);
      const initialCode = savedDraft ?? STARTER_CODE;
      setCode(initialCode);
      codeRef.current = initialCode;

      const initialRemaining = getRemainingMs(
        resolvedSession.expiresAt,
        getServerNow(clockRef.current)
      );
      setRemainingMs(initialRemaining);
      setCountdown(formatCountdown(initialRemaining));
      setSession(resolvedSession);

      releaseLock = acquireWorkspaceLock(resolvedSession.sessionId, {
        onAcquired: () => {
          if (!cancelled) {
            setPhase("active");
          }
        },
        onBlocked: () => {
          if (!cancelled) {
            setPhase("blocked");
          }
        },
      });
    }

    initialize();

    return () => {
      cancelled = true;
      releaseLock?.();
    };
  }, [router]);

  // Countdown, telemetry tracking, snapshot schedule, and queue flushing when active.
  useEffect(() => {
    if (phase !== "active" || !session) {
      return;
    }

    function updateDisplay() {
      const rem = getRemainingMs(
        session.expiresAt,
        getServerNow(clockRef.current)
      );
      setRemainingMs(rem);
      setCountdown(formatCountdown(rem));
    }

    function armDeadlineTimer() {
      deadlineCancelRef.current?.();
      deadlineCancelRef.current = scheduleDeadlineTimer({
        expiresAt: session.expiresAt,
        clock: clockRef.current,
        onExpire: () => {
          updateDisplay();
          performSubmit(session);
        },
      });
    }

    const queue = createEventQueue({
      sessionId: session.sessionId,
      token: session.token,
      onServerSync: (serverNow) => {
        clockRef.current = syncServerClock(clockRef.current, serverNow);
      },
      onAlreadySubmitted: () => {
        finishSubmission(session.sessionId, {
          submittedAt: Date.now(),
          late: false,
        });
      },
    });
    queueRef.current = queue;

    const tracker = createFocusTracker({
      sessionId: session.sessionId,
      getTimestamp: () => getServerNow(clockRef.current),
      emitEvent: (type, payload, ts) => queue.enqueue(type, payload, ts),
    });
    trackerRef.current = tracker;
    tracker.restoreOnLoad();

    function captureAndEnqueueSnapshot() {
      if (tracker.getState().stopped) {
        return;
      }
      const ts = getServerNow(clockRef.current);
      const dataUrl = captureSimulatedSnapshot(ts);
      setLatestSnapshotUrl(dataUrl);
      queue.enqueue("snapshot", { dataUrl }, ts);
    }

    captureAndEnqueueSnapshot();
    queue.flushOnce({ keepalive: false });

    const snapshotTimer = setInterval(
      captureAndEnqueueSnapshot,
      SNAPSHOT_INTERVAL_MS
    );
    const flushTimer = setInterval(() => {
      queue.flushOnce({ keepalive: false });
    }, FLUSH_INTERVAL_MS);

    telemetryTimersRef.current = {
      snapshot: snapshotTimer,
      flush: flushTimer,
    };

    updateDisplay();
    armDeadlineTimer();
    const displayTimer = setInterval(updateDisplay, 250);

    function onWindowBlur() {
      tracker.handleAway("blur");
    }

    function onWindowFocus() {
      tracker.handleReturn("focus");
    }

    function onPageHide() {
      tracker.handlePageHide();
      queue.flushOnce({ keepalive: true });
    }

    function onPageShow(event) {
      tracker.handlePageShow(event);
    }

    async function onVisibilityChange() {
      tracker.handleVisibilityChange();
      if (document.visibilityState === "hidden") {
        queue.flushOnce({ keepalive: true });
        return;
      }

      try {
        const me = await fetchSessionMe(session.token);
        if (me.status === "Submitted" || me.submittedAt !== null) {
          finishSubmission(session.sessionId, me);
          return;
        }
        clockRef.current = syncServerClock(clockRef.current, me.serverNow);
        updateDisplay();
        armDeadlineTimer();
      } catch {
        // Keep monotonic performance.now clock on transient sync failure.
      }
    }

    window.addEventListener("blur", onWindowBlur);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      stopTelemetry();
      clearInterval(displayTimer);
      deadlineCancelRef.current?.();
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [phase, session, performSubmit, finishSubmission, stopTelemetry]);

  function handleCodeChange(nextCode) {
    setCode(nextCode);
    if (session?.sessionId) {
      setDraftCode(session.sessionId, nextCode);
    }
  }

  function handleEditorPaste(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const length = extractPasteLength(event);
    queueRef.current.enqueue(
      "clipboard_paste",
      buildClipboardPayload("paste", length),
      getServerNow(clockRef.current)
    );
  }

  function handleEditorDrop(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const length = extractDropLength(event);
    queueRef.current.enqueue(
      "clipboard_paste",
      buildClipboardPayload("drop", length),
      getServerNow(clockRef.current)
    );
  }

  if (phase === "loading") {
    return (
      <main className={styles.centerCard}>
        <h1>Loading TestX Assessment...</h1>
        <p>Restoring your session and synchronizing the server clock.</p>
      </main>
    );
  }

  if (phase === "blocked") {
    return (
      <main className={styles.centerCard} role="alert">
        <h1>Assessment Open in Another Tab</h1>
        <p>
          Only one browser tab may run the assessment workspace at a time.
          Please continue in your original tab or close it to take over here.
        </p>
      </main>
    );
  }

  if (phase === "submitted") {
    return (
      <main className={styles.centerCard}>
        <h1>TestX Assessment Submitted</h1>
        <p>
          Your solution has been recorded
          {receipt?.late ? " (flagged as submitted after grace period)." : "."}
        </p>
        {receipt?.submittedAt && (
          <p>
            Submitted at: {new Date(receipt.submittedAt).toLocaleString()}
          </p>
        )}
        <Link href="/" className={styles.secondaryLink}>
          Return to Onboarding
        </Link>
      </main>
    );
  }

  const isUrgent = remainingMs <= 60_000;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.identity}>
            <h1>TestX Assessment</h1>
            <p>
              {session.name} ({session.email})
            </p>
          </div>

          <div className={styles.controls}>
            <div className={styles.monitoringBadge}>
              <span className={styles.statusDot} aria-hidden="true" />
              <span>Monitoring active</span>
              {latestSnapshotUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={latestSnapshotUrl}
                  alt="Latest simulated monitoring snapshot"
                  className={styles.snapshotThumb}
                />
              )}
            </div>

            <div
              className={`${styles.timer} ${isUrgent ? styles.timerUrgent : ""}`}
              role="timer"
              aria-label="Remaining time"
            >
              {countdown}
            </div>

            <button
              type="button"
              className={styles.submitBtn}
              onClick={() => performSubmit(session)}
              disabled={submitting || locked}
            >
              {submitting ? "Submitting..." : "Submit Assessment"}
            </button>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.questionCard} aria-labelledby="prompt-label">
          <div id="prompt-label" className={styles.questionLabel}>
            Problem Prompt
          </div>
          <p className={styles.questionText}>
            {session.question ?? ASSESSMENT_QUESTION}
          </p>
        </section>

        {submitAlert && (
          <div className={styles.alert} role="alert">
            {submitAlert}
          </div>
        )}

        <CodeEditor
          value={code}
          onChange={handleCodeChange}
          disabled={locked}
          onPaste={handleEditorPaste}
          onDrop={handleEditorDrop}
        />
      </main>
    </div>
  );
}
