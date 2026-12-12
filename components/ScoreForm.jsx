"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./SessionAuditView.module.css";

export default function ScoreForm({ sessionId, initialScore }) {
  const router = useRouter();
  const [value, setValue] = useState(
    initialScore === null || initialScore === undefined
      ? ""
      : String(initialScore)
  );
  const [savedScore, setSavedScore] = useState(initialScore);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage("");
    setError("");

    const trimmed = value.trim();
    if (!trimmed) {
      setError("Enter a score from 0 to 100.");
      return;
    }

    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100) {
      setError("Score must be a whole number between 0 and 100.");
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(`/api/reviewer/sessions/${sessionId}/score`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ score: parsed }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data?.error?.message || "Unable to save score.");
        return;
      }
      setSavedScore(data.score);
      setMessage(`Score saved (${data.score} / 100).`);
      router.refresh();
    } catch {
      setError("Network error while saving score.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className={styles.scoreForm} onSubmit={handleSubmit} noValidate>
      <div className={styles.scoreInputGroup}>
        <label htmlFor="reviewer-score" className={styles.scoreLabel}>
          Score (0–100)
        </label>
        <input
          id="reviewer-score"
          name="score"
          type="number"
          min={0}
          max={100}
          step={1}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={saving}
          className={styles.scoreInput}
          placeholder="0-100"
        />
        <button type="submit" disabled={saving} className={styles.scoreBtn}>
          {saving ? "Saving..." : "Save Score"}
        </button>
      </div>
      <div className={styles.scoreMeta}>
        Current score:{" "}
        <strong>
          {savedScore === null || savedScore === undefined
            ? "Not scored"
            : `${savedScore} / 100`}
        </strong>
      </div>
      {error && (
        <p className={styles.scoreError} role="alert">
          {error}
        </p>
      )}
      {message && <p className={styles.scoreSaved}>{message}</p>}
    </form>
  );
}
