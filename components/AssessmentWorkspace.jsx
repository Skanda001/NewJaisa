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
  createServerClock,
  formatCountdown,
  getRemainingMs,
  getServerNow,
  scheduleDeadlineTimer,
  syncServerClock,
} from "@/lib/client/clock.js";
import { acquireWorkspaceLock } from "@/lib/client/lock.js";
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

  const clockRef = useRef(null);
  const codeRef = useRef(code);
  const submitInFlightRef = useRef(false);
  const deadlineCancelRef = useRef(null);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const finishSubmission = useCallback((sessionId, result) => {
    clearSessionStorage(sessionId);
    const completed = {
      submittedAt: result.submittedAt ?? Date.now(),
      late: Boolean(result.late),
    };
    setLastCompleted(completed);
    setReceipt(completed);
    setPhase("submitted");
  }, []);

  const performSubmit = useCallback(
    async (targetSession) => {
      if (!targetSession || submitInFlightRef.current) {
        return;
      }
      submitInFlightRef.current = true;
      setLocked(true);
      setSubmitting(true);
      setSubmitAlert("");

      try {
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
    [finishSubmission]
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
        // Offline / 5xx fallback: use cached session timing.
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

  // Countdown interval, deadline timeout, and visibility re-sync when active.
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

    updateDisplay();
    armDeadlineTimer();

    const displayTimer = setInterval(updateDisplay, 250);

    async function handleVisibilityChange() {
      if (document.visibilityState !== "visible") {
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

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(displayTimer);
      deadlineCancelRef.current?.();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [phase, session, performSubmit, finishSubmission]);

  function handleCodeChange(nextCode) {
    setCode(nextCode);
    if (session?.sessionId) {
      setDraftCode(session.sessionId, nextCode);
    }
  }

  if (phase === "loading") {
    return (
      <main className={styles.centerCard}>
        <h1>Loading Assessment...</h1>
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
        <h1>Assessment Submitted</h1>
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
            <h1>Coding Assessment</h1>
            <p>
              {session.name} ({session.email})
            </p>
          </div>

          <div className={styles.controls}>
            <div className={styles.monitoringBadge}>
              <span className={styles.statusDot} aria-hidden="true" />
              <span>Monitoring active</span>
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

        <CodeEditor value={code} onChange={handleCodeChange} disabled={locked} />
      </main>
    </div>
  );
}
