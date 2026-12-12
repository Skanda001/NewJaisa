# TestX Proctored Assessment — Visual Walkthrough

This visual guide walks through every candidate and reviewer screen in **TestX**. All screenshots were generated against a production build using `node scripts/capture-screenshots.mjs` (separate from `npm run test:e2e`).

---

## 1. Candidate Onboarding (`/`)

![Candidate Onboarding](screenshots/01-onboarding.png)

- Collects **Full Name**, **Email Address**, and explicit consent for webcam/screen monitoring (stating clearly that captured snapshots are simulated periodic frames).
- **Start Assessment** stays disabled until consent is ticked and while a request is in flight.
- Rejects empty, whitespace-only, or invalid inputs on both client and server, and enforces one attempt per email (`409 Conflict` on repeat start).
- Redirects to `/assessment` automatically if `localStorage` holds an active token or pending submission.

---

## 2. Coding Assessment Workspace (`/assessment`)

![Candidate Coding Workspace](screenshots/02-workspace.png)

- Displays the assessment prompt (`firstUniqueChar(s)`), a monospace code editor with synchronized line numbers (`Tab` inserts 2 spaces, `20,000` character cap), and live draft persistence in `localStorage`.
- Header bar shows candidate identity, the **Monitoring active** badge with the latest simulated `160x120` JPEG canvas snapshot thumbnail, a server-synced countdown timer starting at `15:00`, and **Submit Assessment**.
- Enforces single-tab execution via the Web Locks API and captures strictly alternating `integrity_blur` / `integrity_focus` events, `clipboard_paste` / drag-drop character counts, and `30s` simulated snapshots into a persistent `<50 KB` batched queue.

---

## 3. Offline Retry & Local Caching (`/assessment`)

![Offline Submission Retry Alert](screenshots/04-offline-retry.png)

- From the first manual or deadline-triggered submit attempt, the editor and submit button lock immediately (`Submission Locked`) and the cached code in `localStorage` becomes final across reloads.
- If the network is offline or the server returns `5xx`, a `role="alert"` banner informs the candidate while exponential backoff, `online` event listeners, and page-load restoration retry automatically.

---

## 4. Submission Confirmation (`/assessment`)

![Submission Confirmation](screenshots/03-submitted.png)

- Once the server confirms submission (`200 OK` or `409 Conflict`), the client clears the session token, draft, and queue from `localStorage` and displays the completion timestamp.
- Reloading or using browser **Back** never reopens the editor.

---

## 5. Reviewer Candidate Roster (`/reviewer`)

![Reviewer Candidate Roster](screenshots/05-reviewer-roster.png)

- Protected by HTTP Basic authentication in `proxy.js` (using `REVIEWER_PASSWORD`; access denied when unset).
- Summarizes attempt counts (`Total`, `Submitted`, `In-Progress`, `Expired`, `Sessions with Flags`) and lists each attempt with status badge, score (`Not scored` until graded), flagged event count, and **View Audit** link.

---

## 6. Reviewer Session Audit View (`/reviewer/sessions/[id]`)

![Reviewer Session Audit](screenshots/06-reviewer-audit.png)

- Side-by-side view of the syntax-highlighted submission (rendered as React elements without `dangerouslySetInnerHTML`) and chronological telemetry timeline with `+mm:ss` offsets, paste/drop lengths, simulated snapshot thumbnails, and highlighted flagged events.
- Displays **Integrity Summary & Flags** (`>3` tab switches, `>100`-character paste/drop, late submission) and an interactive **0–100 Score** form persisted via `PATCH /api/reviewer/sessions/:id/score`.
- Gracefully renders fallback rows (`Unreadable event`, `Missing events`, `No telemetry recorded`, `No return recorded`, and `Snapshot unavailable`) if telemetry is missing or corrupted.

---

### Regenerating Screenshots

```bash
npm run build
node scripts/capture-screenshots.mjs
```
