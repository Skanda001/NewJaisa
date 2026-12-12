"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import CodeEditor from "@/components/CodeEditor.jsx";
import ThemeToggle from "@/components/ThemeToggle.jsx";
import { ApiError, fetchSessionMe } from "@/lib/client/api.js";
import {
  requestMicrophoneStream,
  startMicrophoneMonitor,
  stopMediaStream,
} from "@/lib/client/audioMonitor.js";
import {
  buildClipboardPayload,
  extractCopyLength,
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
import {
  clearLastCompleted,
  clearSessionStorage,
  getActiveSession,
  getDraftCode,
  getLastCompleted,
  getPendingSubmission,
  setActiveSession,
  setDraftCode,
  setLastCompleted,
} from "@/lib/client/storage.js";
import { createSubmitManager } from "@/lib/client/submission.js";
import { ASSESSMENT_QUESTION, STARTER_CODE } from "@/lib/services/constants.js";
import styles from "./AssessmentWorkspace.module.css";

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
  const [micStatus, setMicStatus] = useState("starting"); // starting | active | unavailable
  const [micLevel, setMicLevel] = useState(0);
  const [receipt, setReceipt] = useState(null);

  const clockRef = useRef(null);
  const codeRef = useRef(code);
  const streamRef = useRef(null);
  const audioMonitorRef = useRef(null);
  const deadlineCancelRef = useRef(null);
  const displayTimerRef = useRef(null);
  const queueRef = useRef(null);
  const trackerRef = useRef(null);
  const submitManagerRef = useRef(null);
  const flushTimerRef = useRef(null);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const stopTelemetryAndTimers = useCallback(() => {
    trackerRef.current?.stop();
    audioMonitorRef.current?.stop();
    audioMonitorRef.current = null;
    stopMediaStream(streamRef.current);
    streamRef.current = null;

    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (displayTimerRef.current) {
      clearInterval(displayTimerRef.current);
      displayTimerRef.current = null;
    }
    deadlineCancelRef.current?.();
    deadlineCancelRef.current = null;
  }, []);

  const finishSubmission = useCallback(
    (sessionId, result) => {
      stopTelemetryAndTimers();
      clearSessionStorage(sessionId);
      const completed = {
        submittedAt: result?.submittedAt ?? Date.now(),
        late: Boolean(result?.late),
      };
      setLastCompleted(completed);
      setReceipt(completed);
      setSubmitting(false);
      setPhase("submitted");
    },
    [stopTelemetryAndTimers]
  );

  // Guard browser back/bfcache navigation after submission.
  useEffect(() => {
    function handleGlobalPageShow() {
      const active = getActiveSession();
      if (!active?.token) {
        const completed = getLastCompleted();
        if (completed) {
          setReceipt(completed);
          setPhase("submitted");
        }
      }
    }
    window.addEventListener("pageshow", handleGlobalPageShow);
    return () => window.removeEventListener("pageshow", handleGlobalPageShow);
  }, []);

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
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 404)
        ) {
          clearSessionStorage(stored.sessionId);
          clearLastCompleted();
          router.replace("/");
          return;
        }
        clockRef.current = createServerClock(stored.serverNow ?? Date.now());
      }

      const pending = getPendingSubmission(resolvedSession.sessionId);
      if (pending) {
        const finalCode = pending.code ?? STARTER_CODE;
        setCode(finalCode);
        codeRef.current = finalCode;
        setLocked(true);
        if (pending.status === "failed_permanent") {
          setSubmitAlert(
            `Submission rejected and automatic retries have stopped: ${pending.errorMessage} Your cached solution remains preserved.`
          );
        } else if (pending.lastError) {
          setSubmitAlert(
            `Submission paused offline (${pending.lastError}). Retrying automatically...`
          );
        }
      } else {
        const savedDraft = getDraftCode(resolvedSession.sessionId);
        const initialCode = savedDraft ?? STARTER_CODE;
        setCode(initialCode);
        codeRef.current = initialCode;
      }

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

  // Active workspace lifecycle: submit manager, telemetry, countdown, and online recovery.
  useEffect(() => {
    if (phase !== "active" || !session) {
      return;
    }

    let cancelled = false;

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

    const submitManager = createSubmitManager({
      sessionId: session.sessionId,
      token: session.token,
      queue,
      onLocked: (finalCode) => {
        stopTelemetryAndTimers();
        setLocked(true);
        if (typeof finalCode === "string") {
          setCode(finalCode);
          codeRef.current = finalCode;
        }
      },
      onBeforeAttempt: () => {
        setSubmitting(true);
      },
      onRetryScheduled: ({ attempts, delayMs, message }) => {
        setSubmitting(false);
        setSubmitAlert(
          `Unable to reach server (${message}). Your solution is cached locally and will retry automatically in ${Math.max(
            1,
            Math.ceil(delayMs / 1000)
          )}s (attempt ${attempts}).`
        );
      },
      onPermanentError: (message) => {
        setSubmitting(false);
        setSubmitAlert(
          `Submission rejected and automatic retries have stopped: ${message} Your cached solution remains preserved.`
        );
      },
      onSuccess: (result) => {
        finishSubmission(session.sessionId, result);
      },
    });
    submitManagerRef.current = submitManager;

    function handleOnline() {
      submitManager.triggerOnlineRetry();
    }
    window.addEventListener("online", handleOnline);

    if (submitManager.resumeOnLoad()) {
      return () => {
        submitManager.dispose();
        window.removeEventListener("online", handleOnline);
      };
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
          submitManager.initiate(codeRef.current);
        },
      });
    }

    const tracker = createFocusTracker({
      sessionId: session.sessionId,
      getTimestamp: () => getServerNow(clockRef.current),
      emitEvent: (type, payload, ts) => queue.enqueue(type, payload, ts),
    });
    trackerRef.current = tracker;
    tracker.restoreOnLoad();

    async function startAudioMonitoring() {
      const micRes = await requestMicrophoneStream();
      if (cancelled || tracker.getState().stopped) {
        stopMediaStream(micRes.stream);
        return;
      }
      if (!micRes.ok) {
        setMicStatus("unavailable");
        return;
      }
      streamRef.current = micRes.stream;
      setMicStatus("active");
      audioMonitorRef.current = startMicrophoneMonitor(micRes.stream, {
        getTimestamp: () => getServerNow(clockRef.current),
        onLevel: ({ level }) => {
          if (!cancelled) {
            setMicLevel(level);
          }
        },
        onNoiseDetected: (payload) => {
          if (!tracker.getState().stopped) {
            queue.enqueue(
              "background_noise",
              payload,
              getServerNow(clockRef.current)
            );
          }
        },
      });
    }

    startAudioMonitoring();

    flushTimerRef.current = setInterval(() => {
      queue.flushOnce({ keepalive: false });
    }, FLUSH_INTERVAL_MS);

    updateDisplay();
    armDeadlineTimer();
    displayTimerRef.current = setInterval(updateDisplay, 250);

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
      cancelled = true;
      submitManager.dispose();
      stopTelemetryAndTimers();
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("blur", onWindowBlur);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [phase, session, finishSubmission, stopTelemetryAndTimers]);

  function handleCodeChange(nextCode) {
    if (locked) {
      return;
    }
    setCode(nextCode);
    if (session?.sessionId) {
      setDraftCode(session.sessionId, nextCode);
    }
  }

  function handleManualSubmit() {
    if (!session || locked || submitManagerRef.current?.isInFlight()) {
      return;
    }
    submitManagerRef.current?.initiate(codeRef.current);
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

  function handleEditorCopy(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const length = extractCopyLength(event);
    queueRef.current.enqueue(
      "clipboard_copy",
      buildClipboardPayload("copy", length),
      getServerNow(clockRef.current)
    );
  }

  function handleEditorCut(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const length = extractCopyLength(event);
    queueRef.current.enqueue(
      "clipboard_copy",
      buildClipboardPayload("cut", length),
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
  let buttonLabel = "Submit Assessment";
  if (submitting) {
    buttonLabel = "Submitting...";
  } else if (locked) {
    buttonLabel = "Submission Locked";
  }

  const noiseActive = micLevel >= 12;

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <div className={styles.identity}>
            <h1>
              Test<span className={styles.brandAccent}>X</span> Assessment
            </h1>
            <p>
              {session.name} ({session.email})
            </p>
          </div>

          <div className={styles.controls}>
            <ThemeToggle />
            <div className={styles.monitoringBadge}>
              <div className={styles.monitoringText}>
                <span className={styles.monitoringTitle}>
                  <span className={styles.statusDot} aria-hidden="true" />
                  <span>Monitoring active</span>
                </span>
                {micStatus === "active" ? (
                  <div className={styles.audioMeterWrap}>
                    <span>Mic</span>
                    <div className={styles.audioMeterTrack} aria-hidden="true">
                      <div
                        className={`${styles.audioMeterFill} ${
                          noiseActive ? styles.audioMeterHigh : ""
                        }`}
                        style={{ width: `${micLevel}%` }}
                      />
                    </div>
                    <span>{micLevel}%</span>
                  </div>
                ) : (
                  <span className={styles.monitoringMeta}>
                    {micStatus === "unavailable"
                      ? "Focus & Clipboard (Mic unavailable)"
                      : "Focus, Clipboard & Mic"}
                  </span>
                )}
              </div>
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
              onClick={handleManualSubmit}
              disabled={submitting || locked}
            >
              {buttonLabel}
            </button>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section
          className={styles.questionCard}
          aria-labelledby="prompt-label"
          onCopy={handleEditorCopy}
        >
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
          onCopy={handleEditorCopy}
          onCut={handleEditorCut}
          onDrop={handleEditorDrop}
        />
      </main>
    </div>
  );
}
