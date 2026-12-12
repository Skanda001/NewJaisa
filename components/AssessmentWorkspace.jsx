"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import CodeEditor from "@/components/CodeEditor.jsx";
import ThemeToggle from "@/components/ThemeToggle.jsx";
import { ApiError, fetchSessionMe } from "@/lib/client/api.js";
import { startMicrophoneMonitor } from "@/lib/client/audioMonitor.js";
import {
  captureProofSnapshot,
  inspectCameraFrame,
  requestCameraAndMicStream,
  stopMediaStream,
} from "@/lib/client/cameraMonitor.js";
import { createExternalDeviceMonitor } from "@/lib/client/deviceMonitor.js";
import { createVisionModelScanner } from "@/lib/client/visionModels.js";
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
import { runQuestionTestCases } from "@/lib/client/codeRunner.js";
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
import { LARGE_PASTE_THRESHOLD, STARTER_CODE } from "@/lib/services/constants.js";
import { formatTestValue, getQuestionById } from "@/lib/services/questions.js";
import styles from "./AssessmentWorkspace.module.css";

const FLUSH_INTERVAL_MS = 4_000;
const CAMERA_CHECK_INTERVAL_MS = 500;
const CAMERA_ISSUE_COOLDOWN_MS = 15_000;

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
  const [leftTab, setLeftTab] = useState("description"); // description | tests
  const [selectedCaseIndex, setSelectedCaseIndex] = useState(0);
  const [runningTests, setRunningTests] = useState(false);
  const [testRunResult, setTestRunResult] = useState(null);

  const clockRef = useRef(null);
  const codeRef = useRef(code);
  const testSummaryRef = useRef(null);
  const hiddenVideoRef = useRef(null);
  const streamRef = useRef(null);
  const audioMonitorRef = useRef(null);
  const deviceMonitorRef = useRef(null);
  const visionScannerRef = useRef(null);
  const deadlineCancelRef = useRef(null);
  const displayTimerRef = useRef(null);
  const queueRef = useRef(null);
  const trackerRef = useRef(null);
  const submitManagerRef = useRef(null);
  const flushTimerRef = useRef(null);
  const cameraCheckTimerRef = useRef(null);
  const lastCameraIssueAtRef = useRef(0);
  const lastFaceIssueAtRef = useRef(0);
  const consecutiveAnomalyRef = useRef({ kind: null, subtype: null, count: 0 });
  const faceAnomalyRef = useRef({ subtype: null, count: 0 });
  const cameraBaselineRef = useRef(null);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  const stopTelemetryAndTimers = useCallback(() => {
    trackerRef.current?.stop();
    audioMonitorRef.current?.stop();
    audioMonitorRef.current = null;
    deviceMonitorRef.current?.stop();
    deviceMonitorRef.current = null;
    visionScannerRef.current?.dispose();
    visionScannerRef.current = null;
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (hiddenVideoRef.current) {
      hiddenVideoRef.current.srcObject = null;
    }

    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    if (cameraCheckTimerRef.current) {
      clearInterval(cameraCheckTimerRef.current);
      cameraCheckTimerRef.current = null;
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
          questionId: me.questionId ?? stored.questionId,
          question: me.question ?? stored.question,
          questionData: me.questionData ?? stored.questionData,
          starterCode: me.starterCode ?? stored.starterCode,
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

      const activeQ =
        resolvedSession.questionData ?? getQuestionById(resolvedSession.questionId);
      const pending = getPendingSubmission(resolvedSession.sessionId);
      if (pending) {
        const finalCode = pending.code ?? activeQ.starterCode ?? STARTER_CODE;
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
        const initialCode =
          savedDraft ?? resolvedSession.starterCode ?? activeQ.starterCode ?? STARTER_CODE;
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
          submitManager.initiate(codeRef.current, testSummaryRef.current);
        },
      });
    }

    function recordViolationProof(reason, detail, ts = getServerNow(clockRef.current)) {
      if (trackerRef.current?.getState().stopped || !queueRef.current) {
        return;
      }
      const proof = captureProofSnapshot({
        videoEl: hiddenVideoRef.current,
        reason,
        detail,
        violation: true,
        timestamp: ts,
      });
      queueRef.current.enqueue(
        "snapshot",
        {
          dataUrl: proof.dataUrl,
          source: proof.source,
          violation: true,
          reason: proof.reason,
          detail: proof.detail,
        },
        ts
      );
    }

    const tracker = createFocusTracker({
      sessionId: session.sessionId,
      getTimestamp: () => getServerNow(clockRef.current),
      emitEvent: (type, payload, ts) => {
        queue.enqueue(type, payload, ts);
        if (type === "integrity_blur") {
          recordViolationProof(
            "tab_switch",
            `Left assessment (${payload?.source ?? "blur"})`,
            ts
          );
        } else if (type === "integrity_focus") {
          recordViolationProof(
            "tab_return",
            `Returned to assessment (${payload?.source ?? "focus"})`,
            ts
          );
        }
      },
    });
    trackerRef.current = tracker;
    tracker.restoreOnLoad();

    let cleanVideoEnded = null;

    async function startSilentProctoring() {
      const mediaRes = await requestCameraAndMicStream();
      if (cancelled || tracker.getState().stopped) {
        stopMediaStream(mediaRes.stream);
        return;
      }
      if (!mediaRes.ok) {
        setMicStatus("unavailable");
        recordViolationProof(
          "camera_unavailable",
          mediaRes.message || "Camera access unavailable or revoked"
        );
        return;
      }

      streamRef.current = mediaRes.stream;
      const hiddenVideo = hiddenVideoRef.current;
      if (hiddenVideo) {
        hiddenVideo.srcObject = mediaRes.stream;
        await hiddenVideo.play().catch(() => {});
      }

      const [videoTrack] = mediaRes.stream.getVideoTracks();
      if (videoTrack && typeof videoTrack.addEventListener === "function") {
        const onTrackEnded = () => {
          if (
            !cancelled &&
            !tracker.getState().stopped &&
            Date.now() - lastCameraIssueAtRef.current >= CAMERA_ISSUE_COOLDOWN_MS
          ) {
            lastCameraIssueAtRef.current = Date.now();
            recordViolationProof(
              "camera_unavailable",
              "Camera video track ended during assessment"
            );
          }
        };
        videoTrack.addEventListener("ended", onTrackEnded);
        cleanVideoEnded = () =>
          videoTrack.removeEventListener("ended", onTrackEnded);
      }

      cameraBaselineRef.current = null;
      consecutiveAnomalyRef.current = { kind: null, subtype: null, count: 0 };
      faceAnomalyRef.current = { subtype: null, count: 0 };
      let warmUpSkipped = false;
      let scanInFlight = false;

      const visionScanner = createVisionModelScanner();
      visionScannerRef.current = visionScanner;
      visionScanner.init().catch(() => {});

      cameraCheckTimerRef.current = setInterval(() => {
        if (cancelled || tracker.getState().stopped || scanInFlight) {
          return;
        }
        // Skip first warm-up tick unless lens is completely covered so auto-exposure stabilizes.
        if (!warmUpSkipped) {
          warmUpSkipped = true;
          return;
        }
        scanInFlight = true;
        try {
          const mlScan = visionScanner.scanFrame(hiddenVideoRef.current);
          const cvScan = inspectCameraFrame(
            hiddenVideoRef.current,
            cameraBaselineRef.current,
            {
              faceBoxes: mlScan.faceBoxes,
              mlActive: mlScan.mlActive,
              hasSeenFace: mlScan.hasSeenFace,
              frameWidth: mlScan.frameWidth ?? 320,
              frameHeight: mlScan.frameHeight ?? 240,
            }
          );
          if (!cvScan.ready) {
            return;
          }
          cameraBaselineRef.current = cvScan.nextBaseline;

          // 1. Mobile phone & camera blockage alerts (ML ObjectDetector prioritized when confident)
          const phoneOrCamera =
            cvScan.kind === "camera_blocked"
              ? cvScan
              : mlScan.phoneFinding ?? cvScan;

          if (!phoneOrCamera.kind) {
            consecutiveAnomalyRef.current = {
              kind: null,
              subtype: null,
              count: 0,
            };
          } else {
            const prev = consecutiveAnomalyRef.current;
            const nextCount =
              prev.kind === phoneOrCamera.kind ? prev.count + 1 : 1;
            const requiredFrames =
              Number.isInteger(phoneOrCamera.requiredFrames) &&
              phoneOrCamera.requiredFrames > 0
                ? phoneOrCamera.requiredFrames
                : 2;
            consecutiveAnomalyRef.current = {
              kind: phoneOrCamera.kind,
              subtype: phoneOrCamera.subtype,
              count: nextCount,
            };

            if (
              nextCount >= requiredFrames &&
              Date.now() - lastCameraIssueAtRef.current >=
                CAMERA_ISSUE_COOLDOWN_MS
            ) {
              lastCameraIssueAtRef.current = Date.now();
              consecutiveAnomalyRef.current = {
                kind: null,
                subtype: null,
                count: 0,
              };
              const ts = getServerNow(clockRef.current);

              if (phoneOrCamera.kind === "external_device") {
                queue.enqueue(
                  "external_device",
                  {
                    subtype: phoneOrCamera.subtype,
                    label: phoneOrCamera.label,
                    detail: phoneOrCamera.detail,
                    deviceKind:
                      phoneOrCamera.source === "ml_object"
                        ? "ml_object_detector"
                        : "camera_vision",
                  },
                  ts
                );
                recordViolationProof("mobile_phone", phoneOrCamera.detail, ts);
              } else {
                recordViolationProof(
                  "camera_blocked",
                  phoneOrCamera.detail,
                  ts
                );
              }
            }
          }

          // 2. Face count monitoring (BlazeFace: multiple faces or candidate left after appearing)
          if (!mlScan.faceFinding) {
            faceAnomalyRef.current = { subtype: null, count: 0 };
          } else {
            const ff = mlScan.faceFinding;
            const prevFace = faceAnomalyRef.current;
            const nextFaceCount =
              prevFace.subtype === ff.subtype ? prevFace.count + 1 : 1;
            faceAnomalyRef.current = {
              subtype: ff.subtype,
              count: nextFaceCount,
            };

            if (
              nextFaceCount >= ff.requiredFrames &&
              Date.now() - lastFaceIssueAtRef.current >= CAMERA_ISSUE_COOLDOWN_MS
            ) {
              lastFaceIssueAtRef.current = Date.now();
              faceAnomalyRef.current = { subtype: null, count: 0 };
              const ts = getServerNow(clockRef.current);
              queue.enqueue(
                "face_violation",
                {
                  subtype: ff.subtype,
                  label: ff.label,
                  detail: ff.detail,
                  count: ff.count,
                },
                ts
              );
              recordViolationProof(ff.subtype, ff.detail, ts);
            }
          }
        } finally {
          scanInFlight = false;
        }
      }, CAMERA_CHECK_INTERVAL_MS);

      if (mediaRes.stream.getAudioTracks().length > 0) {
        setMicStatus("active");
        audioMonitorRef.current = startMicrophoneMonitor(mediaRes.stream, {
          getTimestamp: () => getServerNow(clockRef.current),
          onLevel: ({ level }) => {
            if (!cancelled) {
              setMicLevel(level);
            }
          },
          onNoiseDetected: (payload) => {
            if (!tracker.getState().stopped) {
              const ts = getServerNow(clockRef.current);
              queue.enqueue("background_noise", payload, ts);
              recordViolationProof(
                "background_noise",
                `Background noise (${payload.level}%, peak ${payload.peakDb} dBFS)`,
                ts
              );
            }
          },
        });
      } else {
        setMicStatus("unavailable");
      }

      const deviceMonitor = createExternalDeviceMonitor({
        onExternalDevice: (payload) => {
          if (!cancelled && !tracker.getState().stopped) {
            const ts = getServerNow(clockRef.current);
            queue.enqueue("external_device", payload, ts);
            recordViolationProof(
              payload?.subtype === "mobile_phone_device"
                ? "mobile_phone"
                : "external_device",
              payload.detail || payload.label,
              ts
            );
          }
        },
      });
      deviceMonitorRef.current = deviceMonitor;
      await deviceMonitor.start();
    }

    startSilentProctoring();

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
      cleanVideoEnded?.();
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
    submitManagerRef.current?.initiate(
      codeRef.current,
      testSummaryRef.current
    );
  }

  async function handleRunTests() {
    if (!session || locked || runningTests) {
      return;
    }
    const q = session.questionData ?? getQuestionById(session.questionId);
    setRunningTests(true);
    setLeftTab("tests");

    try {
      const result = await runQuestionTestCases({
        code: codeRef.current,
        question: q,
      });
      setTestRunResult(result);
      setSelectedCaseIndex(0);
      testSummaryRef.current = {
        passedCount: result.passedCount,
        totalCount: result.totalCount,
        verdict: result.verdict,
        runtimeMs: result.runtimeMs,
      };
    } finally {
      setRunningTests(false);
    }
  }

  function captureClipboardProof(reason, detail, ts) {
    if (!queueRef.current || trackerRef.current?.getState().stopped) {
      return;
    }
    const proof = captureProofSnapshot({
      videoEl: hiddenVideoRef.current,
      reason,
      detail,
      violation: true,
      timestamp: ts,
    });
    queueRef.current.enqueue(
      "snapshot",
      {
        dataUrl: proof.dataUrl,
        source: proof.source,
        violation: true,
        reason: proof.reason,
        detail: proof.detail,
      },
      ts
    );
  }

  function handleEditorPaste(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const ts = getServerNow(clockRef.current);
    const length = extractPasteLength(event);
    queueRef.current.enqueue(
      "clipboard_paste",
      buildClipboardPayload("paste", length),
      ts
    );
    if (length > LARGE_PASTE_THRESHOLD) {
      captureClipboardProof(
        "large_paste",
        `Pasted ${length} characters into editor`,
        ts
      );
    }
  }

  function handleEditorCopy(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const ts = getServerNow(clockRef.current);
    const length = extractCopyLength(event);
    queueRef.current.enqueue(
      "clipboard_copy",
      buildClipboardPayload("copy", length),
      ts
    );
    if (length > LARGE_PASTE_THRESHOLD) {
      captureClipboardProof(
        "large_copy",
        `Copied ${length} characters`,
        ts
      );
    }
  }

  function handleEditorCut(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const ts = getServerNow(clockRef.current);
    const length = extractCopyLength(event);
    queueRef.current.enqueue(
      "clipboard_copy",
      buildClipboardPayload("cut", length),
      ts
    );
    if (length > LARGE_PASTE_THRESHOLD) {
      captureClipboardProof(
        "large_copy",
        `Cut ${length} characters`,
        ts
      );
    }
  }

  function handleEditorDrop(event) {
    if (locked || !queueRef.current) {
      return;
    }
    const ts = getServerNow(clockRef.current);
    const length = extractDropLength(event);
    queueRef.current.enqueue(
      "clipboard_paste",
      buildClipboardPayload("drop", length),
      ts
    );
    if (length > LARGE_PASTE_THRESHOLD) {
      captureClipboardProof(
        "large_paste",
        `Dragged ${length} characters into editor`,
        ts
      );
    }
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
  const activeQuestion =
    session.questionData ?? getQuestionById(session.questionId);
  const sampleCases = activeQuestion.testCases.filter((tc) => tc.isSample);
  const displayedCases =
    testRunResult && testRunResult.results.length > 0
      ? testRunResult.results
      : sampleCases.map((tc) => ({
          id: tc.id,
          label: tc.label,
          isSample: true,
          passed: null,
          inputText: tc.args.map(formatTestValue).join(", "),
          expectedText: formatTestValue(tc.expected),
          actualText: null,
          error: null,
        }));
  const activeCase =
    displayedCases[selectedCaseIndex] ?? displayedCases[0] ?? null;

  return (
    <div className={styles.page}>
      <video
        ref={hiddenVideoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        tabIndex={-1}
        className={styles.hiddenCameraFeed}
      />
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
        {submitAlert && (
          <div className={styles.alert} role="alert">
            {submitAlert}
          </div>
        )}

        <div className={styles.workspaceSplit}>
          <section
            className={styles.problemPane}
            aria-label="Problem description and test cases"
            onCopy={handleEditorCopy}
          >
            <div className={styles.paneTabs} role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === "description"}
                className={`${styles.paneTab} ${
                  leftTab === "description" ? styles.paneTabActive : ""
                }`}
                onClick={() => setLeftTab("description")}
              >
                Description
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leftTab === "tests"}
                className={`${styles.paneTab} ${
                  leftTab === "tests" ? styles.paneTabActive : ""
                }`}
                onClick={() => setLeftTab("tests")}
              >
                Test Cases
                {testRunResult && testRunResult.totalCount > 0 && (
                  <span
                    className={`${styles.tabScoreBadge} ${
                      testRunResult.passedCount === testRunResult.totalCount
                        ? styles.tabScorePass
                        : styles.tabScoreFail
                    }`}
                  >
                    {testRunResult.passedCount}/{testRunResult.totalCount}
                  </span>
                )}
              </button>
            </div>

            {leftTab === "description" ? (
              <div className={styles.paneBody}>
                <div className={styles.problemHeader}>
                  <h2 className={styles.problemTitle}>
                    {activeQuestion.title}
                  </h2>
                  <span
                    className={`${styles.difficultyBadge} ${
                      activeQuestion.difficulty === "Medium"
                        ? styles.difficultyMedium
                        : styles.difficultyEasy
                    }`}
                  >
                    {activeQuestion.difficulty}
                  </span>
                </div>

                <p className={styles.questionText}>{activeQuestion.prompt}</p>
                <p className={styles.questionDesc}>
                  {activeQuestion.description}
                </p>

                <div className={styles.examplesList}>
                  {activeQuestion.examples.map((ex, idx) => (
                    <div key={idx} className={styles.exampleBox}>
                      <div className={styles.exampleHeading}>
                        Example {idx + 1}
                      </div>
                      <pre className={styles.examplePre}>
                        <strong>Input:</strong> {ex.input}
                        {"\n"}
                        <strong>Output:</strong> {ex.output}
                        {ex.explanation ? `\nExplanation: ${ex.explanation}` : ""}
                      </pre>
                    </div>
                  ))}
                </div>

                <div className={styles.constraintsBox}>
                  <div className={styles.exampleHeading}>Constraints</div>
                  <ul className={styles.constraintsList}>
                    {activeQuestion.constraints.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <div className={styles.paneBody} aria-live="polite">
                {testRunResult && (
                  <div
                    className={`${styles.verdictBanner} ${
                      testRunResult.verdict === "Accepted"
                        ? styles.verdictPass
                        : styles.verdictFail
                    }`}
                  >
                    <strong>
                      {testRunResult.verdict} (
                      {testRunResult.passedCount} /{" "}
                      {testRunResult.totalCount} passed)
                    </strong>
                    <span>{testRunResult.runtimeMs} ms</span>
                  </div>
                )}

                {testRunResult?.error && (
                  <pre className={styles.errorTrace}>{testRunResult.error}</pre>
                )}

                {displayedCases.length > 0 && (
                  <>
                    <div className={styles.caseTabs}>
                      {displayedCases.map((tc, idx) => (
                        <button
                          key={tc.id}
                          type="button"
                          onClick={() => setSelectedCaseIndex(idx)}
                          className={`${styles.caseTab} ${
                            selectedCaseIndex === idx ? styles.caseTabActive : ""
                          }`}
                        >
                          {tc.passed === true && (
                            <span className={styles.caseDotPass} aria-hidden="true" />
                          )}
                          {tc.passed === false && (
                            <span className={styles.caseDotFail} aria-hidden="true" />
                          )}
                          <span>{tc.label}</span>
                        </button>
                      ))}
                    </div>

                    {activeCase && (
                      <div className={styles.caseDetail}>
                        {activeCase.isSample ? (
                          <>
                            <div className={styles.ioBlock}>
                              <span className={styles.ioLabel}>Input</span>
                              <pre className={styles.ioPre}>
                                {activeCase.inputText}
                              </pre>
                            </div>
                            <div className={styles.ioBlock}>
                              <span className={styles.ioLabel}>
                                Expected Output
                              </span>
                              <pre className={styles.ioPre}>
                                {activeCase.expectedText}
                              </pre>
                            </div>
                            {activeCase.actualText !== null && (
                              <div className={styles.ioBlock}>
                                <span className={styles.ioLabel}>
                                  Your Output
                                </span>
                                <pre
                                  className={`${styles.ioPre} ${
                                    activeCase.passed
                                      ? styles.ioPrePass
                                      : styles.ioPreFail
                                  }`}
                                >
                                  {activeCase.actualText}
                                  {activeCase.error
                                    ? `\n${activeCase.error}`
                                    : ""}
                                </pre>
                              </div>
                            )}
                          </>
                        ) : (
                          <div className={styles.hiddenCaseBox}>
                            <strong>Hidden Verification Case</strong>
                            <p>
                              {activeCase.passed
                                ? "Passed hidden test assertion."
                                : activeCase.error
                                ? `Failed with runtime error: ${activeCase.error}`
                                : "Output did not match expected result."}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}

                {testRunResult?.logs?.length > 0 && (
                  <div className={styles.ioBlock}>
                    <span className={styles.ioLabel}>Console Stdout</span>
                    <pre className={styles.ioPre}>
                      {testRunResult.logs.join("\n")}
                    </pre>
                  </div>
                )}

                {!testRunResult && (
                  <p className={styles.caseHint}>
                    Click <strong>Run Tests</strong> below the editor to verify
                    your solution against {activeQuestion.testCases.length}{" "}
                    automated test cases (3 sample + 2 hidden).
                  </p>
                )}
              </div>
            )}
          </section>

          <section
            className={styles.editorPane}
            aria-label="Solution workspace"
          >
            <CodeEditor
              value={code}
              onChange={handleCodeChange}
              disabled={locked}
              onPaste={handleEditorPaste}
              onCopy={handleEditorCopy}
              onCut={handleEditorCut}
              onDrop={handleEditorDrop}
            />

            <div className={styles.editorFooter}>
              <span className={styles.runnerStatus}>
                {runningTests
                  ? "Running test cases in sandbox..."
                  : testRunResult
                  ? `${testRunResult.verdict} • ${testRunResult.passedCount}/${testRunResult.totalCount} cases passed (${testRunResult.runtimeMs} ms)`
                  : `Function: ${activeQuestion.functionName}(...) • ${activeQuestion.testCases.length} cases`}
              </span>
              <button
                type="button"
                className={styles.runTestsBtn}
                onClick={handleRunTests}
                disabled={locked || runningTests}
              >
                {runningTests ? "Running..." : "Run Tests"}
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
