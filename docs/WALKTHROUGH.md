# TestX Proctored Assessment — Visual Walkthrough

This visual guide walks through every candidate and reviewer screen in **TestX**. All screenshots were generated against a production build using `node scripts/capture-screenshots.mjs` (separate from `npm run test:e2e`).

---

## 1. Candidate Onboarding (`/`)

![Candidate Onboarding](screenshots/01-onboarding.png)

- Top bar features the **TestX** wordmark, section anchors, a **Light / Dark** theme toggle, **Sign In** (Reviewer Portal), and **Get Started** jump CTA alongside the hero **Start as Candidate →** and **Reviewer Dashboard →** buttons.
- Collects **Full Name**, **Email Address**, and explicit consent for camera, microphone background-noise, tab/focus-switch, and clipboard monitoring, verifying browser camera access (`getUserMedia`) before initializing the server timer.
- **Start Assessment** stays disabled until consent is ticked and while a request is in flight.
- Rejects empty, whitespace-only, or invalid inputs on both client and server, and enforces one attempt per email (`409 Conflict` on repeat start).
- Redirects to `/assessment` automatically if `localStorage` holds an active token or pending submission.

---

## 2. Coding Assessment Workspace (`/assessment`)

![Candidate Coding Workspace](screenshots/02-workspace.png)

- Side-by-side LeetCode-style coding interface: the left pane switches between **Description** (problem prompt, examples, constraints) and **Test Cases** (clickable Case 1–3 + Hidden 1–2 pills, `INPUT`, `EXPECTED OUTPUT`, `YOUR OUTPUT`, `stdout`, and verdict banner), while the right pane hosts the monospace code editor (`Tab` inserts 2 spaces, `20,000` character cap), live draft persistence in `localStorage`, and **Run Tests** inside an isolated opaque-origin `<iframe sandbox="allow-scripts">`. Each session receives a randomly chosen problem from the 5-problem bank persisted in SQLite (`question_id`).
- Header bar shows candidate identity, a **Light / Dark** theme toggle, the **Monitoring active** widget (live microphone noise level meter with graceful fallback status), a server-synced countdown timer starting at `15:00`, and **Submit Assessment** — without displaying any camera preview or snapshots to the candidate.
- Enforces single-tab execution via the Web Locks API and quietly captures strictly alternating `integrity_blur` / `integrity_focus`, `clipboard_copy` (`copy`/`cut`), `clipboard_paste` (`paste`/`drop`), `background_noise` spikes, `external_device` hardware/display/phone detections, camera lens obstruction/loss (`camera_blocked` / `camera_unavailable`), and silent webcam proof photos on every violation into a persistent `<50 KB` batched queue.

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

- Protected by HTTP Basic authentication in `proxy.js` (using `REVIEWER_PASSWORD`; access denied when unset), with a **Light / Dark** theme switcher in the header.
- Summarizes attempt counts (`Total`, `Submitted`, `In-Progress`, `Expired`, `Sessions with Flags`) and lists candidate history with status badges, assigned problem title/difficulty, integrity summary pills (including `Tests: X/Y` / `Not run` and `Proof Pics`), inline violation proof previews, expandable **Quick Report** previews, **View Audit**, and `.jsonl` download links.

---

## 6. Reviewer Session Audit View (`/reviewer/sessions/[id]`)

![Reviewer Session Audit](screenshots/06-reviewer-audit.png)

- Dedicated **Violation Camera Proof** gallery displays all violation-triggered camera photos with `+mm:ss` timestamps, sequence numbers, reason tags, and trigger details.
- Side-by-side view of the **Submitted Code** card (showing the assigned problem prompt, LeetCode test-case verdict badge such as `Accepted (5/5)`, and syntax-highlighted solution rendered as React elements without `dangerouslySetInnerHTML`) and chronological telemetry timeline with `+mm:ss` offsets, copy/cut/paste/drop lengths, background-noise spikes, violation proof thumbnails, and highlighted flagged events.
- Displays **Integrity Summary & Flags** (`>3` tab switches, `>100`-character paste/drop/copy, background noise detected, camera obstructed/unavailable, late submission), an interactive **0–100 Score** form (`PATCH /api/reviewer/sessions/:id/score`), and a **Download Session Log (`.jsonl`)** link for the session's isolated log file (`GET /api/reviewer/sessions/:id/log`).
- Gracefully renders fallback rows (`Unreadable event`, `Missing events`, `No telemetry recorded`, `No return recorded`, and `Snapshot unavailable`) if telemetry is missing or corrupted.

---

### Regenerating Screenshots

```bash
npm run build
node scripts/capture-screenshots.mjs
```
