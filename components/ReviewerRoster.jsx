import Link from "next/link";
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
  const submittedCount = sessions.filter((s) => s.status === "Submitted").length;
  const inProgressCount = sessions.filter(
    (s) => s.status === "In-Progress"
  ).length;
  const expiredCount = sessions.filter((s) => s.status === "Expired").length;
  const flaggedSessionsCount = sessions.filter(
    (s) => s.flaggedCount > 0 || s.late
  ).length;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div>
            <span className={styles.eyebrow}>TestX Reviewer Portal</span>
            <h1 className={styles.title}>Candidate Assessment Roster</h1>
            <p className={styles.subtitle}>
              Inspect active, expired, and submitted attempts along with
              integrity telemetry flags.
            </p>
          </div>
          <Link href="/" className={styles.navLink}>
            Candidate Onboarding
          </Link>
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
                  <th scope="col">Candidate</th>
                  <th scope="col">Email</th>
                  <th scope="col">Status</th>
                  <th scope="col">Score</th>
                  <th scope="col">Flagged Events</th>
                  <th scope="col">Audit</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((session) => (
                  <tr key={session.id}>
                    <td className={styles.candidateName}>{session.name}</td>
                    <td className={styles.emailCell}>{session.email}</td>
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
                      {session.score === null || session.score === undefined ? (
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
                      <Link
                        href={`/reviewer/sessions/${session.id}`}
                        className={styles.inspectLink}
                      >
                        View Audit
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </div>
  );
}
