"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle.jsx";
import SnapshotThumbnail from "./SnapshotThumbnail.jsx";
import styles from "./ReviewerRoster.module.css";

function getStatusClassName(status) {
  if (status === "Submitted") {
    return styles.statusSubmitted;
  }
  if (status === "Expired") {
    return styles.statusExpired;
  }
  return styles.statusInProgress;
}

export default function ReviewerRoster({ sessions = [] }) {
  const [expandedId, setExpandedId] = useState(null);

  const submittedCount = sessions.filter((s) => s.status === "Submitted").length;
  const inProgressCount = sessions.filter(
    (s) => s.status === "In-Progress"
  ).length;
  const expiredCount = sessions.filter((s) => s.status === "Expired").length;
  const flaggedSessionsCount = sessions.filter(
    (s) => s.flaggedCount > 0 || s.late
  ).length;

  function toggleExpanded(id) {
    setExpandedId((prev) => (prev === id ? null : id));
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div>
            <span className={styles.eyebrow}>
              Test<span className={styles.brandAccent}>X</span> Reviewer Portal
            </span>
            <h1 className={styles.title}>
              Assessment History & Integrity Reports
            </h1>
            <p className={styles.subtitle}>
              Complete history of candidate attempts, integrity summaries,
              proctoring flags, and per-session downloadable logs.
            </p>
          </div>
          <div className={styles.headerActions}>
            <ThemeToggle />
            <Link href="/" className={styles.navLink}>
              Candidate Onboarding
            </Link>
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.stats} aria-label="Roster summary">
          <div className={styles.statCard}>
            <div className={styles.statLabel}>Total Attempts</div>
            <div className={styles.statValue}>{sessions.length}</div>
          </div>
          <div className={styles.statCard}>
            <div className={styles.statLabel}>Submitted</div>
            <div className={styles.statValue}>{submittedCount}</div>
          </div>
          <div className={styles.statCard}>
            <div className={styles.statLabel}>In-Progress</div>
            <div className={styles.statValue}>{inProgressCount}</div>
          </div>
          <div className={styles.statCard}>
            <div className={styles.statLabel}>Expired</div>
            <div className={styles.statValue}>{expiredCount}</div>
          </div>
          <div className={styles.statCard}>
            <div className={styles.statLabel}>Sessions with Flags</div>
            <div className={styles.statValue}>{flaggedSessionsCount}</div>
          </div>
        </section>

        <section className={styles.tableCard} aria-label="Candidate attempts">
          {sessions.length === 0 ? (
            <p className={styles.emptyState}>
              No candidate attempts recorded yet.
            </p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">Candidate & History</th>
                  <th scope="col">Status</th>
                  <th scope="col">Summary Report</th>
                  <th scope="col">Score</th>
                  <th scope="col">Flagged Events</th>
                  <th scope="col">Report & Audit</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((session) => {
                  const summary = session.summary ?? {
                    blurCount: 0,
                    largePasteCount: 0,
                    copyCount: 0,
                    noiseCount: 0,
                    flags: [],
                  };
                  const isExpanded = expandedId === session.id;

                  return (
                    <Fragment key={session.id}>
                      <tr>
                        <td>
                          <div className={styles.candidateName}>
                            {session.name}
                          </div>
                          <div className={styles.emailCell}>{session.email}</div>
                          <div
                            className={styles.timeMeta}
                            suppressHydrationWarning
                          >
                            Started:{" "}
                            {new Date(session.startedAt).toLocaleString()}
                            {session.submittedAt
                              ? ` • Submitted: ${new Date(
                                  session.submittedAt
                                ).toLocaleString()}`
                              : ""}
                          </div>
                          {session.question && (
                            <div className={styles.questionMeta}>
                              Problem: <strong>{session.question.title}</strong>{" "}
                              ({session.question.difficulty})
                            </div>
                          )}
                        </td>
                        <td>
                          <span
                            className={`${styles.badge} ${getStatusClassName(
                              session.status
                            )}`}
                          >
                            {session.status}
                          </span>
                          {session.late && (
                            <span className={styles.lateTag}>(Late)</span>
                          )}
                        </td>
                        <td>
                          <div className={styles.reportMetrics}>
                            <span className={styles.metricPill}>
                              Tests:{" "}
                              {session.testSummary
                                ? `${session.testSummary.passedCount}/${session.testSummary.totalCount}`
                                : "Not run"}
                            </span>
                            <span className={styles.metricPill}>
                              Blurs: {summary.blurCount}
                            </span>
                            <span className={styles.metricPill}>
                              Large Pastes: {summary.largePasteCount}
                            </span>
                            <span className={styles.metricPill}>
                              Copies: {summary.copyCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              Noise: {summary.noiseCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              Devices: {summary.externalDeviceCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              Mobile Phones: {summary.mobileCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              Face Alerts: {summary.faceIssueCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              Proof Pics: {summary.violationProofCount ?? 0}
                            </span>
                          </div>
                          <div className={styles.flagsRow}>
                            {summary.flags.length === 0 ? (
                              <span className={styles.cleanTag}>
                                No threshold flags
                              </span>
                            ) : (
                              summary.flags.map((flag) => (
                                <span key={flag.code} className={styles.flagTag}>
                                  {flag.label}
                                </span>
                              ))
                            )}
                          </div>
                          {Array.isArray(session.violationProofs) &&
                            session.violationProofs.length > 0 && (
                              <div
                                className={styles.inlineProofStrip}
                                aria-label="Violation proof previews"
                              >
                                {session.violationProofs
                                  .slice(0, 3)
                                  .map((proof) => (
                                    <SnapshotThumbnail
                                      key={proof.id}
                                      src={proof.dataUrl}
                                      alt={`${proof.label} proof`}
                                      className={styles.inlineProofThumb}
                                      fallbackClassName={
                                        styles.inlineProofFallback
                                      }
                                    />
                                  ))}
                                {session.violationProofs.length > 3 && (
                                  <span className={styles.inlineMoreBadge}>
                                    +{session.violationProofs.length - 3}
                                  </span>
                                )}
                              </div>
                            )}
                        </td>
                        <td>
                          {session.score === null ||
                          session.score === undefined ? (
                            <span className={styles.notScored}>Not scored</span>
                          ) : (
                            <strong>{session.score} / 100</strong>
                          )}
                        </td>
                        <td>
                          {session.flaggedCount > 0 ? (
                            <span className={styles.flaggedBadge}>
                              {session.flaggedCount} flagged
                            </span>
                          ) : (
                            <span className={styles.cleanCount}>0</span>
                          )}
                        </td>
                        <td>
                          <div className={styles.actionsCell}>
                            <button
                              type="button"
                              className={styles.toggleReportBtn}
                              onClick={() => toggleExpanded(session.id)}
                            >
                              {isExpanded ? "Hide Report" : "Quick Report"}
                            </button>
                            <Link
                              href={`/reviewer/sessions/${session.id}`}
                              className={styles.inspectLink}
                            >
                              View Audit
                            </Link>
                            <a
                              href={`/api/reviewer/sessions/${session.id}/log`}
                              download={`session-${session.id}.jsonl`}
                              className={styles.subLink}
                            >
                              Download Log (.jsonl)
                            </a>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr className={styles.expandedRow}>
                          <td colSpan={6}>
                            <div className={styles.expandedPanel}>
                              <div>
                                <strong>Submitted Solution Preview</strong>
                                <pre className={styles.codePreview}>
                                  {session.code || "No code submitted yet."}
                                </pre>
                              </div>
                              <div>
                                <strong>Integrity Report Details</strong>
                                <ul className={styles.summaryList}>
                                  {session.question && (
                                    <li>
                                      Assigned Problem:{" "}
                                      {session.question.title} (
                                      {session.question.difficulty})
                                    </li>
                                  )}
                                  <li>
                                    Test Cases:{" "}
                                    {session.testSummary
                                      ? `${session.testSummary.verdict} (${session.testSummary.passedCount}/${session.testSummary.totalCount} passed)`
                                      : "Not run"}
                                  </li>
                                  <li>
                                    Tab / Window Switches: {summary.blurCount}
                                  </li>
                                  <li>
                                    Large Pastes / Drops (&gt;100 chars):{" "}
                                    {summary.largePasteCount}
                                  </li>
                                  <li>
                                    Copy / Cut Events: {summary.copyCount ?? 0}
                                  </li>
                                  <li>
                                    Background Noise Spikes:{" "}
                                    {summary.noiseCount ?? 0}
                                  </li>
                                  <li>
                                    External Devices / Displays:{" "}
                                    {summary.externalDeviceCount ?? 0} (Mobile Phones:{" "}
                                    {summary.mobileCount ?? 0})
                                  </li>
                                  <li>
                                    Camera Obstructions / Losses:{" "}
                                    {summary.cameraIssueCount ?? 0} • Face Alerts:{" "}
                                    {summary.faceIssueCount ?? 0}
                                  </li>
                                  <li>
                                    Violation Proof Photos:{" "}
                                    {summary.violationProofCount ?? 0}
                                  </li>
                                  <li>
                                    Total Recorded Events:{" "}
                                    {session.eventCount ?? 0}
                                  </li>
                                  <li>
                                    Late Submission:{" "}
                                    {session.late ? "Yes" : "No"}
                                  </li>
                                </ul>

                                {Array.isArray(session.violationProofs) &&
                                  session.violationProofs.length > 0 && (
                                    <div className={styles.quickProofBlock}>
                                      <strong>Violation Camera Proof</strong>
                                      <div className={styles.quickProofGrid}>
                                        {session.violationProofs.map((proof) => (
                                          <figure
                                            key={proof.id}
                                            className={styles.quickProofCard}
                                          >
                                            <SnapshotThumbnail
                                              src={proof.dataUrl}
                                              alt={`${proof.label} proof at ${
                                                proof.offset ?? "+00:00"
                                              }`}
                                              className={styles.quickProofImg}
                                              fallbackClassName={
                                                styles.quickProofFallback
                                              }
                                            />
                                            <figcaption
                                              className={
                                                styles.quickProofCaption
                                              }
                                            >
                                              <span
                                                className={
                                                  styles.quickProofBadge
                                                }
                                              >
                                                {proof.label}
                                              </span>
                                              <span>
                                                {proof.offset ?? "+00:00"}
                                              </span>
                                            </figcaption>
                                          </figure>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
