import Link from "next/link";
import { getLanguageLabel } from "@/lib/services/languages.js";
import ThemeToggle from "./ThemeToggle.jsx";
import HighlightedCode from "./HighlightedCode.jsx";
import ScoreForm from "./ScoreForm.jsx";
import SnapshotThumbnail from "./SnapshotThumbnail.jsx";
import styles from "./SessionAuditView.module.css";

function getStatusClass(status) {
  if (status === "Submitted") {
    return styles.statusSubmitted;
  }
  if (status === "Expired") {
    return styles.statusExpired;
  }
  return styles.statusInProgress;
}

function renderTimelineRow(item) {
  if (item.kind === "missing") {
    return (
      <li
        key={item.id}
        className={`${styles.timelineItem} ${styles.timelineFallback}`}
      >
        <div className={styles.timelineTop}>
          <span className={styles.offset}>Gap</span>
          <span>
            seq #{item.fromSeq}
            {item.toSeq > item.fromSeq ? `–#${item.toSeq}` : ""}
          </span>
        </div>
        <div className={styles.eventTitle}>Missing events</div>
        <div className={styles.eventDetail}>
          {item.count} expected telemetry event{item.count === 1 ? "" : "s"} not
          recorded between sequence numbers.
        </div>
      </li>
    );
  }

  if (item.kind === "unreadable") {
    return (
      <li
        key={item.id}
        className={`${styles.timelineItem} ${styles.timelineFallback}`}
      >
        <div className={styles.timelineTop}>
          <span className={styles.offset}>
            {item.offset ?? "Unknown time"}
          </span>
          <span>{item.seq !== null ? `seq #${item.seq}` : "No seq"}</span>
        </div>
        <div className={styles.eventTitle}>Unreadable event</div>
        <div className={styles.eventDetail}>
          Corrupt or unrecognized telemetry entry ({item.rawType}).
        </div>
      </li>
    );
  }

  const rowClass = `${styles.timelineItem} ${
    item.flagged ? styles.timelineFlagged : ""
  }`;

  return (
    <li key={item.id} className={rowClass}>
      <div className={styles.timelineTop}>
        <span className={styles.offset}>{item.offset ?? "+00:00"}</span>
        <span>seq #{item.seq}</span>
      </div>

      {item.type === "integrity_blur" && (
        <>
          <div className={styles.eventTitle}>
            Focus Lost (integrity_blur)
          </div>
          <div className={styles.eventDetail}>Source: {item.source}</div>
          {item.noReturnRecorded && (
            <span className={styles.noReturnTag}>No return recorded</span>
          )}
        </>
      )}

      {item.type === "integrity_focus" && (
        <>
          <div className={styles.eventTitle}>
            Focus Regained (integrity_focus)
          </div>
          <div className={styles.eventDetail}>Source: {item.source}</div>
        </>
      )}

      {item.type === "clipboard_paste" && (
        <>
          <div className={styles.eventTitle}>
            {item.source === "drop" ? "Text Dropped" : "Clipboard Paste"} (
            {item.length} characters)
          </div>
          <div className={styles.eventDetail}>
            {item.flagged
              ? "Flagged: exceeds 100-character threshold"
              : "Within threshold"}
          </div>
        </>
      )}

      {item.type === "clipboard_copy" && (
        <>
          <div className={styles.eventTitle}>
            {item.source === "cut" ? "Clipboard Cut" : "Clipboard Copy"} (
            {item.length} characters)
          </div>
          <div className={styles.eventDetail}>
            {item.flagged
              ? "Flagged: exceeds 100-character threshold"
              : "Logged copy/cut operation"}
          </div>
        </>
      )}

      {item.type === "background_noise" && (
        <>
          <div className={styles.eventTitle}>
            Background Noise Detected (Level {item.level}%)
          </div>
          <div className={styles.eventDetail}>
            {item.peakDb !== null ? `Peak ${item.peakDb} dBFS` : "Audio spike"}
            {item.durationMs !== null ? ` • Sustained ${item.durationMs}ms` : ""}
          </div>
        </>
      )}

      {item.type === "external_device" && (
        <>
          <div className={styles.eventTitle}>{item.label}</div>
          <div className={styles.eventDetail}>
            {item.detail}
            {item.deviceKind ? ` • Type: ${item.deviceKind}` : ""}
          </div>
        </>
      )}

      {item.type === "face_violation" && (
        <>
          <div className={styles.eventTitle}>{item.label}</div>
          <div className={styles.eventDetail}>{item.detail}</div>
        </>
      )}

      {item.type === "mic_disabled" && (
        <>
          <div className={styles.eventTitle}>
            Microphone Disabled / Muted ({item.reason ?? "unavailable"})
          </div>
          <div className={styles.eventDetail}>
            {item.detail ?? "Microphone input was unavailable or muted during the assessment."}
          </div>
        </>
      )}

      {item.type === "fullscreen_exit" && (
        <>
          <div className={styles.eventTitle}>
            Exited Fullscreen ({item.reason ?? "exited_fullscreen"})
          </div>
          <div className={styles.eventDetail}>
            {item.detail ?? "Candidate exited fullscreen mode during the assessment."}
          </div>
        </>
      )}

      {item.type === "snapshot" && (
        <>
          <div className={styles.eventTitle}>
            {item.violation
              ? `Violation Proof — ${item.reasonLabel ?? "Integrity Violation"}`
              : item.source === "webcam"
              ? "Webcam Monitoring Snapshot"
              : "Monitoring Snapshot"}
          </div>
          {item.detail && (
            <div className={styles.eventDetail}>{item.detail}</div>
          )}
          <SnapshotThumbnail
            src={item.dataUrl}
            alt={
              item.violation
                ? `${item.reasonLabel ?? "Violation"} proof at ${
                    item.offset ?? "+00:00"
                  }`
                : `Webcam snapshot at ${item.offset ?? "+00:00"}`
            }
            className={styles.thumb}
            fallbackClassName={styles.thumbFallback}
          />
        </>
      )}
    </li>
  );
}

export default function SessionAuditView({ data }) {
  const { session, summary, timeline, violationProofs = [] } = data;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div>
            <Link href="/reviewer" className={styles.backLink}>
              ← Back to TestX Roster
            </Link>
            <h1 className={styles.title}>{session.name}</h1>
            <p className={styles.meta}>
              {session.email} • Started{" "}
              {new Date(session.startedAt).toLocaleString()}
              {session.submittedAt
                ? ` • Submitted ${new Date(session.submittedAt).toLocaleString()}`
                : ""}
            </p>
          </div>

          <div className={styles.statusRow}>
            <ThemeToggle />
            <span className={`${styles.badge} ${getStatusClass(session.status)}`}>
              {session.status}
            </span>
            {session.late && (
              <span className={styles.lateBadge}>Late Submission</span>
            )}
          </div>
        </div>
      </header>

      <main className={styles.main}>
        <section className={styles.summaryGrid} aria-label="Audit summary and scoring">
          <div className={styles.card}>
            <h2 className={styles.cardTitle}>Integrity Summary & Flags</h2>
            <div className={styles.metricsRow}>
              <div>
                <span className={styles.metricLabel}>Tab Switches</span>
                <span className={styles.metricValue}>{summary.blurCount}</span>
              </div>
              <div>
                <span className={styles.metricLabel}>Large Pastes / Drops</span>
                <span className={styles.metricValue}>
                  {summary.largePasteCount}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Copy / Cut Events</span>
                <span className={styles.metricValue}>
                  {summary.copyCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Background Noise</span>
                <span className={styles.metricValue}>
                  {summary.noiseCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>External Devices</span>
                <span className={styles.metricValue}>
                  {summary.externalDeviceCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Mobile Phones</span>
                <span className={styles.metricValue}>
                  {summary.mobileCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Face Alerts</span>
                <span className={styles.metricValue}>
                  {summary.faceIssueCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Camera Issues</span>
                <span className={styles.metricValue}>
                  {summary.cameraIssueCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Mic Disabled</span>
                <span className={styles.metricValue}>
                  {summary.micIssueCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Fullscreen Exits</span>
                <span className={styles.metricValue}>
                  {summary.fullscreenExitCount ?? 0}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Violation Pics</span>
                <span className={styles.metricValue}>
                  {summary.violationProofCount ?? violationProofs.length}
                </span>
              </div>
              <div>
                <span className={styles.metricLabel}>Flagged Events</span>
                <span className={styles.metricValue}>
                  {summary.flaggedEventCount}
                </span>
              </div>
            </div>

            {summary.flags.length === 0 ? (
              <p className={styles.noFlags}>No summary flags triggered.</p>
            ) : (
              <ul className={styles.flagList} aria-label="Summary flags">
                {summary.flags.map((flag) => (
                  <li key={flag.code} className={styles.flagChip}>
                    {flag.label} ({flag.detail})
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={styles.card}>
            <h2 className={styles.cardTitle}>Reviewer Evaluation</h2>
            <ScoreForm sessionId={session.id} initialScore={session.score} />
            <div className={styles.logDownloadRow}>
              <span>Isolated log: {session.logFileName ?? `${session.id}.jsonl`}</span>
              <a
                href={`/api/reviewer/sessions/${session.id}/log`}
                download={session.logFileName ?? `${session.id}.jsonl`}
                className={styles.downloadLogLink}
              >
                Download Session Log (.jsonl)
              </a>
            </div>
          </div>
        </section>

        <section className={styles.card} aria-label="Violation camera proof">
          <div className={styles.proofHeader}>
            <h2 className={styles.cardTitle}>Violation Camera Proof</h2>
            <span className={styles.proofCountBadge}>
              {violationProofs.length} photo
              {violationProofs.length === 1 ? "" : "s"} captured
            </span>
          </div>
          {violationProofs.length === 0 ? (
            <p className={styles.noFlags}>
              No violation camera proof photos were triggered during this session.
            </p>
          ) : (
            <div className={styles.proofGrid}>
              {violationProofs.map((proof) => (
                <article key={proof.id} className={styles.proofCard}>
                  <SnapshotThumbnail
                    src={proof.dataUrl}
                    alt={`${proof.label} proof at ${proof.offset ?? "+00:00"}`}
                    className={styles.proofThumb}
                    fallbackClassName={styles.proofThumbFallback}
                  />
                  <div className={styles.proofMetaRow}>
                    <span className={styles.offset}>
                      {proof.offset ?? "+00:00"}
                    </span>
                    <span className={styles.proofSeq}>seq #{proof.seq}</span>
                  </div>
                  <div className={styles.proofReasonBadge}>{proof.label}</div>
                  {proof.detail && (
                    <p className={styles.eventDetail}>{proof.detail}</p>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        <section className={styles.splitLayout} aria-label="Code and telemetry timeline">
          <div className={styles.card}>
            <div className={styles.codeHeaderRow}>
              <h2 className={styles.cardTitle}>
                Submitted Code ({getLanguageLabel(session.language)})
              </h2>
              {session.testSummary ? (
                <span
                  className={`${styles.testSummaryBadge} ${
                    session.testSummary.verdict === "Accepted"
                      ? styles.testSummaryPass
                      : styles.testSummaryFail
                  }`}
                >
                  {session.testSummary.verdict} (
                  {session.testSummary.passedCount}/
                  {session.testSummary.totalCount})
                </span>
              ) : (
                <span className={styles.testSummaryNone}>Tests: Not run</span>
              )}
            </div>
            {session.question && (
              <div className={styles.assignedQuestionBox}>
                <strong>
                  {session.question.title} ({session.question.difficulty})
                </strong>
                <p>{session.question.prompt}</p>
              </div>
            )}
            <HighlightedCode
              code={session.code}
              language={session.language ?? "javascript"}
            />
          </div>

          <div className={styles.card}>
            <h2 className={styles.cardTitle}>Chronological Telemetry Timeline</h2>
            {timeline.length === 0 ? (
              <p className={styles.emptyTimeline}>No telemetry recorded</p>
            ) : (
              <ul className={styles.timelineList}>
                {timeline.map((item) => renderTimelineRow(item))}
              </ul>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
