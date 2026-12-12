"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ApiError, startSession } from "@/lib/client/api.js";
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

  useEffect(() => {
    if (mountState === "redirect") {
      router.replace("/assessment");
    }
  }, [mountState, router]);

  const checkingRedirect = mountState !== "ready";

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setFormError("");
    const validation = validateOnboardingInput({ name, email, consent });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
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
        question: result.question,
      });
      setDraftCode(result.sessionId, result.starterCode ?? STARTER_CODE);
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
      <main className={styles.wrapper}>
        <div className={styles.card}>
          <p className={styles.subtitle}>Checking session status...</p>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.wrapper}>
      <section className={styles.card} aria-labelledby="onboarding-title">
        <header className={styles.header}>
          <span className={styles.eyebrow}>TestX Technical Assessment</span>
          <h1 id="onboarding-title" className={styles.title}>
            Candidate Onboarding
          </h1>
          <p className={styles.subtitle}>
            Enter your details and acknowledge monitoring consent to start your
            15-minute timed coding assessment.
          </p>
        </header>

        <div className={styles.rules}>
          <strong>Before you begin:</strong>
          <ul>
            <li>The timer starts as soon as you begin and runs for 15:00.</li>
            <li>
              Tab switches, paste/drop counts, and periodic snapshots are
              recorded for review.
            </li>
            <li>Only one attempt is permitted per email address.</li>
          </ul>
        </div>

        <form className={styles.form} onSubmit={handleSubmit} noValidate>
          <div className={styles.field}>
            <label htmlFor="candidate-name" className={styles.label}>
              Full Name
            </label>
            <input
              id="candidate-name"
              name="name"
              type="text"
              autoComplete="name"
              className={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? "name-error" : undefined}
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
              aria-describedby={fieldErrors.email ? "email-error" : undefined}
              placeholder="ada@example.com"
              required
            />
            {fieldErrors.email && (
              <span id="email-error" className={styles.fieldError}>
                {fieldErrors.email}
              </span>
            )}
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
              I consent to webcam and screen monitoring during this assessment.
              (Note: captured snapshots are simulated periodic frames; no live
              camera stream is recorded.)
            </span>
          </label>
          {fieldErrors.consent && (
            <span className={styles.fieldError}>{fieldErrors.consent}</span>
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
      </section>
    </main>
  );
}
