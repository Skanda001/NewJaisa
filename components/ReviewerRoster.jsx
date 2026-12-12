"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import Link from "next/link";
import ThemeToggle from "@/components/ThemeToggle.jsx";
import {
  buildReportFilterQuery,
  filterReviewerSessions,
} from "@/lib/services/assessment.js";
import { SUPPORTED_LANGUAGES } from "@/lib/services/constants.js";
import { getLanguageLabel } from "@/lib/services/languages.js";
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

export default function ReviewerRoster({
  sessions = [],
  initialQuestionBank = null,
}) {
  const [expandedId, setExpandedId] = useState(null);
  const [questionBank, setQuestionBank] = useState(
    initialQuestionBank ?? { builtInCount: 5, customQuestions: [] }
  );
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadingQuestions, setUploadingQuestions] = useState(false);
  const [uploadFeedback, setUploadFeedback] = useState(null);
  const [deletingQuestionId, setDeletingQuestionId] = useState(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [flagFilter, setFlagFilter] = useState("all");
  const [scoreFilter, setScoreFilter] = useState("all");
  const [questionFilter, setQuestionFilter] = useState("all");
  const [languageFilter, setLanguageFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const fileInputRef = useRef(null);

  const submittedCount = sessions.filter((s) => s.status === "Submitted").length;
  const inProgressCount = sessions.filter(
    (s) => s.status === "In-Progress"
  ).length;
  const expiredCount = sessions.filter((s) => s.status === "Expired").length;
  const flaggedSessionsCount = sessions.filter(
    (s) => s.flaggedCount > 0 || s.late
  ).length;

  const uniqueQuestions = useMemo(() => {
    const map = new Map();
    for (const s of sessions) {
      if (s.question?.id && !map.has(s.question.id)) {
        map.set(s.question.id, s.question.title || s.question.id);
      }
    }
    return [...map.entries()].map(([id, title]) => ({ id, title }));
  }, [sessions]);

  const activeFilters = useMemo(
    () => ({
      status: statusFilter,
      flag: flagFilter,
      score: scoreFilter,
      question: questionFilter,
      language: languageFilter,
      q: searchQuery,
    }),
    [
      statusFilter,
      flagFilter,
      scoreFilter,
      questionFilter,
      languageFilter,
      searchQuery,
    ]
  );

  const filteredSessions = useMemo(
    () => filterReviewerSessions(sessions, activeFilters),
    [sessions, activeFilters]
  );

  const reportQuery = useMemo(
    () => buildReportFilterQuery(activeFilters),
    [activeFilters]
  );
  const hasActiveFilters = Boolean(reportQuery);

  function clearFilters() {
    setStatusFilter("all");
    setFlagFilter("all");
    setScoreFilter("all");
    setQuestionFilter("all");
    setLanguageFilter("all");
    setSearchQuery("");
  }

  function toggleExpanded(id) {
    setExpandedId((prev) => (prev === id ? null : id));
  }

  async function refreshQuestionBank() {
    const response = await fetch("/api/reviewer/questions", {
      cache: "no-store",
    });
    if (response.ok) {
      const data = await response.json();
      setQuestionBank(data);
    }
  }

  async function handleQuestionUpload(event) {
    event.preventDefault();
    if (!selectedFile || uploadingQuestions) {
      setUploadFeedback({
        kind: "error",
        message: "Please choose a .csv or .pdf file to upload.",
      });
      return;
    }

    setUploadingQuestions(true);
    setUploadFeedback(null);

    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const response = await fetch("/api/reviewer/questions", {
        method: "POST",
        body: formData,
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        setUploadFeedback({
          kind: "error",
          message:
            body?.error?.message ||
            "Could not import questions from that file.",
        });
        return;
      }

      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await refreshQuestionBank();
      setUploadFeedback({
        kind: "success",
        message: `Imported ${body.importedCount ?? 0} question${
          body.importedCount === 1 ? "" : "s"
        } into the active assessment pool.`,
      });
    } catch {
      setUploadFeedback({
        kind: "error",
        message: "Upload failed due to a network error.",
      });
    } finally {
      setUploadingQuestions(false);
    }
  }

  async function handleDeleteCustomQuestion(questionId) {
    if (!questionId || deletingQuestionId) {
      return;
    }
    setDeletingQuestionId(questionId);
    setUploadFeedback(null);
    try {
      const response = await fetch(
        `/api/reviewer/questions/${encodeURIComponent(questionId)}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        setUploadFeedback({
          kind: "error",
          message: body?.error?.message || "Failed to delete custom question.",
        });
        return;
      }
      await refreshQuestionBank();
      setUploadFeedback({
        kind: "success",
        message: "Custom question removed from the pool.",
      });
    } finally {
      setDeletingQuestionId(null);
    }
  }

  const customQuestions = Array.isArray(questionBank?.customQuestions)
    ? questionBank.customQuestions
    : [];
  const totalPoolCount =
    Number(questionBank?.builtInCount ?? 5) + customQuestions.length;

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
              proctoring flags, question bank uploads, and filtered bulk reports.
            </p>
          </div>
          <div className={styles.headerActions}>
            <ThemeToggle />
            <a
              href="/api/reviewer/sessions/report"
              download="testx-all-candidates-report.csv"
              className={styles.downloadBtn}
            >
              Download All Students Report (CSV)
            </a>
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

        <section
          className={styles.questionBankCard}
          aria-label="Recruiter question bank and file upload"
        >
          <div className={styles.questionBankHeader}>
            <div>
              <h2 className={styles.questionBankTitle}>
                Question Bank & Upload (CSV / PDF)
              </h2>
              <p className={styles.questionBankDesc}>
                Active pool: {totalPoolCount} questions (
                {questionBank?.builtInCount ?? 5} built-in +{" "}
                {customQuestions.length} uploaded). New candidates are assigned a
                random question from the active pool.
              </p>
            </div>
            <a
              href="/api/reviewer/questions?sample=1"
              download="testx-sample-questions.csv"
              className={styles.sampleCsvLink}
            >
              Download Sample CSV
            </a>
          </div>

          <form className={styles.uploadForm} onSubmit={handleQuestionUpload}>
            <label htmlFor="question-upload-file" className={styles.fileLabel}>
              <span>Choose .csv or .pdf file</span>
              <input
                ref={fileInputRef}
                id="question-upload-file"
                type="file"
                accept=".csv,.pdf,text/csv,application/pdf"
                className={styles.fileInput}
                onChange={(e) => {
                  const nextFile = e.target.files?.[0] ?? null;
                  setSelectedFile(nextFile);
                  setUploadFeedback(null);
                }}
              />
            </label>
            <button
              type="submit"
              className={styles.uploadBtn}
              disabled={uploadingQuestions || !selectedFile}
            >
              {uploadingQuestions ? "Uploading..." : "Upload Questions"}
            </button>
          </form>

          {uploadFeedback && (
            <div
              role="status"
              className={
                uploadFeedback.kind === "error"
                  ? styles.uploadError
                  : styles.uploadSuccess
              }
            >
              {uploadFeedback.message}
            </div>
          )}

          {customQuestions.length > 0 && (
            <div className={styles.customQuestionsWrap}>
              <h3 className={styles.customQuestionsHeading}>
                Uploaded Questions ({customQuestions.length})
              </h3>
              <ul className={styles.customQuestionsList}>
                {customQuestions.map((q) => (
                  <li key={q.id} className={styles.customQuestionItem}>
                    <div className={styles.customQuestionInfo}>
                      <strong>{q.title}</strong>
                      <span className={styles.customQuestionMeta}>
                        {q.difficulty} • <code>{q.functionName}</code> •{" "}
                        {q.testCases?.length ?? 0} test cases • Source:{" "}
                        {q.source?.toUpperCase() || "CSV"}
                      </span>
                    </div>
                    <button
                      type="button"
                      className={styles.deleteQuestionBtn}
                      disabled={deletingQuestionId === q.id}
                      onClick={() => handleDeleteCustomQuestion(q.id)}
                    >
                      {deletingQuestionId === q.id ? "Removing..." : "Delete"}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section
          className={styles.filterCard}
          aria-label="Filter candidates and bulk download reports"
        >
          <div className={styles.filterControls}>
            <div className={styles.filterField}>
              <label htmlFor="filter-status">Status</label>
              <select
                id="filter-status"
                className={styles.filterSelect}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="Submitted">Submitted</option>
                <option value="In-Progress">In-Progress</option>
                <option value="Expired">Expired</option>
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="filter-flag">Flags / Violations</label>
              <select
                id="filter-flag"
                className={styles.filterSelect}
                value={flagFilter}
                onChange={(e) => setFlagFilter(e.target.value)}
              >
                <option value="all">All Candidates</option>
                <option value="flagged">Flagged Only</option>
                <option value="clean">Clean (No Flags)</option>
                <option value="late">Late Submissions</option>
                <option value="tab_switch">Tab Switches (&gt;0)</option>
                <option value="large_clipboard">Large Paste / Copy</option>
                <option value="mic_disabled">Microphone Disabled</option>
                <option value="fullscreen_exit">Fullscreen Exited</option>
                <option value="mobile_or_device">Mobile / External Device</option>
                <option value="camera_or_face">Camera / Face Violations</option>
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="filter-score">Score</label>
              <select
                id="filter-score"
                className={styles.filterSelect}
                value={scoreFilter}
                onChange={(e) => setScoreFilter(e.target.value)}
              >
                <option value="all">All Scores</option>
                <option value="scored">Scored</option>
                <option value="unscored">Not Scored</option>
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="filter-question">Problem</label>
              <select
                id="filter-question"
                className={styles.filterSelect}
                value={questionFilter}
                onChange={(e) => setQuestionFilter(e.target.value)}
              >
                <option value="all">All Problems</option>
                {uniqueQuestions.map((q) => (
                  <option key={q.id} value={q.id}>
                    {q.title}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="filter-language">Language</label>
              <select
                id="filter-language"
                className={styles.filterSelect}
                value={languageFilter}
                onChange={(e) => setLanguageFilter(e.target.value)}
              >
                <option value="all">All Languages</option>
                {SUPPORTED_LANGUAGES.map((langId) => (
                  <option key={langId} value={langId}>
                    {getLanguageLabel(langId)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="filter-search">Search</label>
              <input
                id="filter-search"
                type="search"
                className={styles.filterInput}
                placeholder="Name or email..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.filterFooter}>
            <span className={styles.filterCount}>
              Showing {filteredSessions.length} of {sessions.length} attempts
            </span>
            <div className={styles.filterActions}>
              {hasActiveFilters && (
                <button
                  type="button"
                  className={styles.filterClearBtn}
                  onClick={clearFilters}
                >
                  Clear Filters
                </button>
              )}
              <a
                href={`/api/reviewer/sessions/report${
                  reportQuery ? `?${reportQuery}` : ""
                }`}
                download={
                  hasActiveFilters
                    ? "testx-filtered-candidates-report.csv"
                    : "testx-all-candidates-report.csv"
                }
                className={styles.filterDownloadBtn}
              >
                Download {hasActiveFilters ? "Filtered" : "All"} CSV Reports (
                {filteredSessions.length})
              </a>
              <a
                href={`/api/reviewer/sessions/report?format=json${
                  reportQuery ? `&${reportQuery}` : ""
                }`}
                download={
                  hasActiveFilters
                    ? "testx-filtered-audit-reports.json"
                    : "testx-all-audit-reports.json"
                }
                className={styles.filterJsonBtn}
              >
                Download {hasActiveFilters ? "Filtered" : "All"} Full Reports
                (JSON)
              </a>
            </div>
          </div>
        </section>

        <section className={styles.tableCard} aria-label="Candidate attempts">
          {sessions.length === 0 ? (
            <p className={styles.emptyState}>
              No candidate attempts recorded yet.
            </p>
          ) : filteredSessions.length === 0 ? (
            <p className={styles.emptyState}>
              No candidate attempts match the active filters.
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
                {filteredSessions.map((session) => {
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
                              Lang: {getLanguageLabel(session.language)}
                            </span>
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
                              Mic Off: {summary.micIssueCount ?? 0}
                            </span>
                            <span className={styles.metricPill}>
                              FS Exits: {summary.fullscreenExitCount ?? 0}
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
                                    Language:{" "}
                                    {getLanguageLabel(session.language)}
                                  </li>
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
                                    Microphone Disabled / Muted:{" "}
                                    {summary.micIssueCount ?? 0}
                                  </li>
                                  <li>
                                    Fullscreen Exits:{" "}
                                    {summary.fullscreenExitCount ?? 0}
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
