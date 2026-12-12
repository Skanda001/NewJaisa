"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ThemeToggle from "@/components/ThemeToggle.jsx";
import { ApiError, startSession } from "@/lib/client/api.js";
import {
  requestCameraAndMicStream,
  stopMediaStream,
} from "@/lib/client/cameraMonitor.js";
import {
  clearLastCompleted,
  hasActiveOrPendingSession,
  setActiveSession,
  setDraftCode,
} from "@/lib/client/storage.js";
import { STARTER_CODE } from "@/lib/services/constants.js";
import { validateOnboardingInput } from "@/lib/services/validation.js";
import styles from "./OnboardingForm.module.css";

function subscribeToStorage(callback) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function getClientRedirectState() {
  return hasActiveOrPendingSession() ? "redirect" : "ready";
}

function getServerRedirectState() {
  return "checking";
}

export default function OnboardingForm() {
  const router = useRouter();
  const nameInputRef = useRef(null);
  const mountState = useSyncExternalStore(
    subscribeToStorage,
    getClientRedirectState,
    getServerRedirectState
  );
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checkingPerms, setCheckingPerms] = useState(false);
  const [permNotice, setPermNotice] = useState("");
  const [permStatus, setPermStatus] = useState({
    camera: "prompt",
    microphone: "prompt",
  });

  useEffect(() => {
    if (mountState === "redirect") {
      router.replace("/assessment");
    }
  }, [mountState, router]);

  useEffect(() => {
    if (
      mountState !== "ready" ||
      typeof navigator === "undefined" ||
      typeof navigator.permissions?.query !== "function"
    ) {
      return;
    }
    let cancelled = false;
    const cleanups = [];

    async function inspectPermissions() {
      for (const name of ["camera", "microphone"]) {
        try {
          const res = await navigator.permissions.query({ name });
          if (cancelled) {
            return;
          }
          setPermStatus((prev) => ({ ...prev, [name]: res.state }));
          const onChange = () => {
            if (!cancelled) {
              setPermStatus((prev) => ({ ...prev, [name]: res.state }));
            }
          };
          res.addEventListener?.("change", onChange);
          cleanups.push(() => res.removeEventListener?.("change", onChange));
        } catch {
          // Permissions API query for camera/mic may be unavailable in some browsers.
        }
      }
    }

    inspectPermissions();
    return () => {
      cancelled = true;
      for (const fn of cleanups) {
        fn();
      }
    };
  }, [mountState]);

  const checkingRedirect = mountState !== "ready";

  async function handleRequestMediaPermissions() {
    if (checkingPerms || submitting) {
      return;
    }
    setFormError("");
    setPermNotice("");
    setCheckingPerms(true);
    try {
      const mediaRes = await requestCameraAndMicStream();
      if (!mediaRes.ok) {
        setPermStatus((prev) => ({
          ...prev,
          camera: mediaRes.code === "PERMISSION_DENIED" ? "denied" : prev.camera,
        }));
        setFormError(
          mediaRes.message ||
            "Camera permission was denied. Allow Camera in browser site settings and retry."
        );
        return;
      }

      const hasAudio =
        !mediaRes.micBlocked && mediaRes.stream.getAudioTracks().length > 0;
      setPermStatus({
        camera: "granted",
        microphone: hasAudio
          ? "granted"
          : mediaRes.micBlocked
          ? "denied"
          : "unavailable",
      });
      if (!hasAudio && mediaRes.micBlocked) {
        setPermNotice(
          "Camera is allowed, while Microphone permission is blocked in this browser/webview. You can still start the assessment (a Microphone Disabled flag will be logged), or open http://localhost:3000 in Chrome/Edge to allow Microphone."
        );
      }
      stopMediaStream(mediaRes.stream);
    } finally {
      setCheckingPerms(false);
    }
  }

  function focusCheckIn(event) {
    event?.preventDefault();
    if (permStatus.camera === "prompt" || permStatus.microphone === "prompt") {
      handleRequestMediaPermissions();
    }
    const el = document.getElementById("candidate-checkin");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    nameInputRef.current?.focus({ preventScroll: true });
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setFormError("");
    setPermNotice("");
    const validation = validateOnboardingInput({ name, email, consent });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      // Request Camera & Microphone in windowed mode first so browser prompts never conflict with fullscreen.
      const mediaRes = await requestCameraAndMicStream();
      if (!mediaRes.ok) {
        setPermStatus((prev) => ({
          ...prev,
          camera: mediaRes.code === "PERMISSION_DENIED" ? "denied" : prev.camera,
        }));
        setFormError(
          mediaRes.message ||
            "Camera access is required to start the assessment."
        );
        setSubmitting(false);
        return;
      }
      const hasAudio =
        !mediaRes.micBlocked && mediaRes.stream.getAudioTracks().length > 0;
      setPermStatus({
        camera: "granted",
        microphone: hasAudio
          ? "granted"
          : mediaRes.micBlocked
          ? "denied"
          : "unavailable",
      });
      stopMediaStream(mediaRes.stream);

      const result = await startSession(validation.data);
      clearLastCompleted();
      setActiveSession({
        sessionId: result.sessionId,
        token: result.token,
        name: validation.data.name,
        email: validation.data.email,
        startedAt: result.startedAt,
        expiresAt: result.expiresAt,
        serverNow: result.serverNow,
        questionId: result.questionId,
        question: result.question,
        questionData: result.questionData,
      });
      setDraftCode(result.sessionId, result.starterCode ?? STARTER_CODE);

      if (
        typeof document !== "undefined" &&
        !document.fullscreenElement &&
        typeof document.documentElement?.requestFullscreen === "function"
      ) {
        document.documentElement.requestFullscreen().catch(() => {});
      }

      router.push("/assessment");
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setFieldErrors(err.details);
      }
      setFormError(
        err?.message || "Unable to start assessment. Please try again."
      );
      setSubmitting(false);
    }
  }

  if (checkingRedirect) {
    return (
      <div className={styles.page}>
        <main className={styles.checkingShell}>
          <div className={styles.card}>
            <p className={styles.subtitle}>Checking session status...</p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <header className={styles.navbar}>
        <div className={styles.navInner}>
          <Link href="/" className={styles.brand} aria-label="TestX Home">
            Test<span className={styles.brandAccent}>X</span>
          </Link>

          <nav className={styles.navLinks} aria-label="Primary sections">
            <a href="#features" className={styles.navLink}>
              Features
            </a>
            <a href="#how-it-works" className={styles.navLink}>
              How it Works
            </a>
            <a href="#candidate-checkin" className={styles.navLink}>
              Check-In
            </a>
          </nav>

          <div className={styles.navActions}>
            <ThemeToggle />
            <a href="/reviewer" className={styles.navSignIn}>
              Sign In
            </a>
            <a
              href="#candidate-checkin"
              onClick={focusCheckIn}
              className={styles.navCta}
            >
              Get Started
            </a>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.hero} aria-labelledby="hero-headline">
          <div className={styles.heroPill}>
            <span className={styles.pillDot} aria-hidden="true" />
            <span>Integrity-Proctored Examination Platform</span>
          </div>

          <h1 id="hero-headline" className={styles.heroTitle}>
            Conduct Exams.
            <br />
            <span className={styles.heroAccent}>Securely.</span> Smartly.
          </h1>

          <p className={styles.heroSubtitle}>
            The complete timed coding assessment platform for engineering teams.
            Randomized LeetCode-style problems, multi-language support (JS, Python,
            Java, C++), live test-case checking, camera/audio proctoring, and instant
            audit reports.
          </p>

          <div className={styles.heroActions}>
            <button
              type="button"
              onClick={focusCheckIn}
              className={styles.heroPrimaryBtn}
            >
              Start as Candidate →
            </button>
            <a href="/reviewer" className={styles.heroSecondaryBtn}>
              Reviewer Dashboard →
            </a>
          </div>

          <div
            className={styles.heroPermStrip}
            aria-label="Step 1: Camera and Microphone Access"
          >
            <span
              className={`${styles.permBadge} ${
                permStatus.camera === "granted"
                  ? styles.permGranted
                  : permStatus.camera === "denied"
                  ? styles.permDenied
                  : ""
              }`}
            >
              Camera:{" "}
              {permStatus.camera === "granted"
                ? "Allowed"
                : permStatus.camera === "denied"
                ? "Denied"
                : "Needs Permission"}
            </span>
            <span
              className={`${styles.permBadge} ${
                permStatus.microphone === "granted"
                  ? styles.permGranted
                  : permStatus.microphone === "denied"
                  ? styles.permDenied
                  : ""
              }`}
            >
              Microphone:{" "}
              {permStatus.microphone === "granted"
                ? "Allowed"
                : permStatus.microphone === "denied"
                ? "Denied"
                : "Needs Permission"}
            </span>
            <button
              type="button"
              className={styles.permBtn}
              onClick={handleRequestMediaPermissions}
              disabled={checkingPerms || submitting}
            >
              {checkingPerms
                ? "Requesting Permissions..."
                : "Allow Camera & Microphone"}
            </button>
          </div>
        </section>

        <section
          id="candidate-checkin"
          className={styles.cardSection}
          aria-labelledby="onboarding-title"
        >
          <div className={styles.card}>
            <header className={styles.header}>
              <span className={styles.eyebrow}>TestX Technical Assessment</span>
              <h2 id="onboarding-title" className={styles.title}>
                Candidate Onboarding
              </h2>
              <p className={styles.subtitle}>
                Step 1: Allow camera & microphone access. Step 2: Enter your
                details and acknowledge monitoring consent to start.
              </p>
            </header>

            <div className={styles.rules}>
              <strong>Before you begin:</strong>
              <ul>
                <li>The timer starts as soon as you begin and runs for 15:00.</li>
                <li>
                  Camera access, microphone background-noise, external
                  displays/devices, tab switches, and clipboard activity are
                  monitored and logged per session.
                </li>
                <li>Only one attempt is permitted per email address.</li>
              </ul>
            </div>

            <form className={styles.form} onSubmit={handleSubmit} noValidate>
              <div className={styles.permBox} aria-label="Device permissions">
                <div>
                  <strong className={styles.permTitle}>
                    Step 1 — Camera & Microphone Permissions
                  </strong>
                  <div className={styles.permPills}>
                    <span
                      className={`${styles.permBadge} ${
                        permStatus.camera === "granted"
                          ? styles.permGranted
                          : permStatus.camera === "denied"
                          ? styles.permDenied
                          : ""
                      }`}
                    >
                      Camera:{" "}
                      {permStatus.camera === "granted"
                        ? "Allowed"
                        : permStatus.camera === "denied"
                        ? "Denied"
                        : "Needs Permission"}
                    </span>
                    <span
                      className={`${styles.permBadge} ${
                        permStatus.microphone === "granted"
                          ? styles.permGranted
                          : permStatus.microphone === "denied"
                          ? styles.permDenied
                          : ""
                      }`}
                    >
                      Microphone:{" "}
                      {permStatus.microphone === "granted"
                        ? "Allowed"
                        : permStatus.microphone === "denied"
                        ? "Denied"
                        : "Needs Permission"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className={styles.permBtn}
                  onClick={handleRequestMediaPermissions}
                  disabled={checkingPerms || submitting}
                >
                  {checkingPerms
                    ? "Requesting..."
                    : "Allow Camera & Microphone"}
                </button>
              </div>

              <div className={styles.fieldRow}>
                <div className={styles.field}>
                  <label htmlFor="candidate-name" className={styles.label}>
                    Full Name
                  </label>
                  <input
                    ref={nameInputRef}
                    id="candidate-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    className={styles.input}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={submitting}
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={
                      fieldErrors.name ? "name-error" : undefined
                    }
                    placeholder="Ada Lovelace"
                    required
                  />
                  {fieldErrors.name && (
                    <span id="name-error" className={styles.fieldError}>
                      {fieldErrors.name}
                    </span>
                  )}
                </div>

                <div className={styles.field}>
                  <label htmlFor="candidate-email" className={styles.label}>
                    Email Address
                  </label>
                  <input
                    id="candidate-email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    className={styles.input}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={submitting}
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={
                      fieldErrors.email ? "email-error" : undefined
                    }
                    placeholder="ada@example.com"
                    required
                  />
                  {fieldErrors.email && (
                    <span id="email-error" className={styles.fieldError}>
                      {fieldErrors.email}
                    </span>
                  )}
                </div>
              </div>

              <label className={styles.consentRow} htmlFor="monitoring-consent">
                <input
                  id="monitoring-consent"
                  name="consent"
                  type="checkbox"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  disabled={submitting}
                />
                <span>
                  I consent to camera, microphone, external device/display,
                  tab-switch, and clipboard monitoring during this assessment.
                </span>
              </label>
              {fieldErrors.consent && (
                <span className={styles.fieldError}>{fieldErrors.consent}</span>
              )}

              {permNotice && (
                <div className={styles.permWarning} role="status">
                  {permNotice}
                </div>
              )}

              {formError && (
                <div className={styles.alert} role="alert">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                className={styles.submitBtn}
                disabled={!consent || submitting}
              >
                {submitting ? "Starting Assessment..." : "Start Assessment"}
              </button>
            </form>
          </div>
        </section>

        <section
          id="features"
          className={styles.featureGrid}
          aria-label="Platform capabilities"
        >
          <article className={styles.featureCard}>
            <span className={styles.featureBadge}>01 • Integrity Telemetry</span>
            <h3>Focus & Clipboard Auditing</h3>
            <p>
              Strictly alternating window-blur tracking and copy/cut/paste
              character counts persisted across refreshes and flaky connections.
            </p>
          </article>

          <article id="how-it-works" className={styles.featureCard}>
            <span className={styles.featureBadge}>02 • Audio & Proof Monitor</span>
            <h3>Silent Violation Detection</h3>
            <p>
              Browser-native background audio detection and silent violation-triggered
              camera evidence capture without continuous video recording.
            </p>
          </article>

          <article className={styles.featureCard}>
            <span className={styles.featureBadge}>03 • Instant Reports</span>
            <h3>Per-Session History & Logs</h3>
            <p>
              Server-synced evaluation timeline, syntax-highlighted code audit,
              score persistence, and isolated downloadable .jsonl session logs.
            </p>
          </article>
        </section>
      </main>
    </div>
  );
}
