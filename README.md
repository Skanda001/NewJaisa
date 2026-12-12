# TestX — Proctored Technical Assessment Web App

A timed, single-question proctored coding assessment platform built with **Next.js (App Router)**, **React**, **SQLite (`better-sqlite3`)**, **Vitest**, and **Playwright**.

---

## Fresh-Clone Setup

### Prerequisites
- **Node.js `>= 22.12.0`** (verify with `node -v`)
- **npm**

### 1. Install dependencies
```bash
npm install
```
> `.npmrc` sets `ignore-scripts=true` so `better-sqlite3` uses its bundled N-API prebuilt binary on Windows, macOS, and Linux without requiring C++ build tools.

### 2. Configure environment variables
Copy `.env.example` to `.env.local` and set a strong `REVIEWER_PASSWORD` (reviewer pages and APIs deny access whenever `REVIEWER_PASSWORD` is unset):

- **macOS / Linux:**
  ```bash
  cp .env.example .env.local
  ```
- **Windows (PowerShell):**
  ```powershell
  Copy-Item .env.example .env.local
  ```

Edit `.env.local`:
```env
REVIEWER_PASSWORD=your-strong-reviewer-password
DATABASE_PATH=./data/assessment.db
ASSESSMENT_DURATION_SECONDS=900
```

### 3. Install Playwright Chromium (for E2E tests)
```bash
npx playwright install chromium
```

### 4. Build and run
```bash
npm run build
npm run start
```
For local development:
```bash
npm run dev
```

- **Candidate onboarding:** `http://localhost:3000/`
- **Candidate workspace:** `http://localhost:3000/assessment`
- **Reviewer roster (HTTP Basic Auth; any non-empty username + `REVIEWER_PASSWORD`):** `http://localhost:3000/reviewer`

---

## Architecture & Framework Rationale

### Why this stack
- **Next.js App Router + Route Handlers:** Provides server-rendered dynamic reviewer pages (`dynamic = "force-dynamic"`), `proxy.js` HTTP Basic authentication at the request boundary, and thin REST endpoints in one cohesive JavaScript codebase.
- **SQLite (`better-sqlite3`):** Zero-config embedded persistence with ACID transactions, `WAL` mode, `foreign_keys = ON`, and atomic `UPDATE ... WHERE submitted_at IS NULL` single-submission guarantees.
- **Framework-free domain & client modules (`lib/services/`, `lib/client/`):** Business rules (expiry, 10s grace period, flag heuristics, syntax tokenization) and browser telemetry/resilience (focus state machine, persistent event queue, server-synced clock, submission retry manager) are isolated from React so Vitest can test edge cases deterministically.
- **Vitest + Playwright:** Fast unit/integration verification against temporary SQLite files and full end-to-end verification against production `next start` servers.

### Architecture Diagram

```mermaid
flowchart LR
  C["Candidate Browser (/ and /assessment)"] -->|"AudioContext + Focus/Clipboard Queue"| CL["lib/client (clock, focus, audio, clipboard, submit)"]
  CL -->|"Bearer Token JSON APIs"| API["app/api/sessions/*"]
  R["Reviewer Browser (/reviewer*)"] -->|"HTTP Basic Auth"| PX["proxy.js"]
  PX -->|"Authorized"| RP["Reviewer Pages & APIs"]
  API --> SVC["lib/services (rules, validation, auth)"]
  RP --> SVC
  SVC --> DB["lib/db (SQLite WAL + FK + Per-Session .jsonl Logs)"]
  DB --> FILE[("data/*.db & *-logs/<sessionId>.jsonl")]
```

---

## Commands & Verified Results

All scripts avoid inline environment variables so they run identically on Windows, macOS, and Linux.

| Command | Purpose | Verified Result |
| --- | --- | --- |
| `npm run lint` | Run ESLint (`eslint-config-next`) | Passed (`0` errors, `0` warnings) |
| `npm run test` | Run Vitest unit & integration suites (`tests/unit`, `tests/integration`) | `9` files, `33` tests passed |
| `npm run test:coverage` | Run Vitest with V8 coverage (`@vitest/coverage-v8`) | `9` files, `33` tests passed (`81.96%` statements, `71.17%` branches, `81.5%` functions) |
| `npm run build` | Production build (all DB-backed pages/GET APIs marked `ƒ Dynamic`) | Compiled cleanly (`0` warnings) |
| `npm run test:e2e` | Run Playwright E2E suite against 2 production servers (`900s` & `6s` duration) | `6 passed` (`18 passed` across `--repeat-each=3`) |

---

## Assumptions & Trade-offs

- **One attempt per normalized email:** Repeat starts with the same email return `409 Conflict` so candidates cannot reset the authoritative server clock.
- **Any non-empty Basic Auth username:** `proxy.js` and reviewer API routes accept any non-empty username paired with `REVIEWER_PASSWORD` using constant-time SHA-256 digest comparison.
- **Microphone background-noise monitoring (no camera monitoring):** During the workspace session, `lib/client/audioMonitor.js` requests audio-only permissions (`navigator.mediaDevices.getUserMedia({ audio: true })`) and runs a Web Audio `AnalyserNode` RMS/dBFS detector with sustain + cooldown gating (`10s`) to flag sustained background noise (`background_noise`), degrading gracefully if a microphone is unavailable. Playwright E2E uses Chromium's `--use-fake-ui-for-media-stream` and `--use-fake-device-for-media-stream` flags to verify the real audio monitoring pipeline headlessly.
- **Copy/cut/paste telemetry:** Tracks `clipboard_copy` (`copy`/`cut`) and `clipboard_paste` (`paste`/`drop`) character lengths without capturing clipboard contents.
- **Separate per-session log files:** In addition to SQLite (`sessions` + `events`), every session writes an isolated append-only `.jsonl` log (`data/<dbBase>-logs/<sessionId>.jsonl`) downloadable via `GET /api/reviewer/sessions/:id/log`.
- **Single-tab Web Lock in queued mode:** `acquireWorkspaceLock` requests an exclusive lock in queued mode and releases it on effect cleanup so React StrictMode double mounts in development never self-block, while concurrent second tabs remain blocked and idle.
- **Client clock tamper resistance:** Countdown display and event `client_ts` stamps derive from `serverNow + (performance.now() - anchor)` and re-sync on visibility/API responses, rather than trusting `Date.now()`.

---

## Known Limitations

- **Client telemetry can be blocked or spoofed:** Browser extensions, DevTools, or virtual microphone drivers can alter audio or telemetry signals; server deadlines (`expires_at + 10s grace`) remain authoritative.
- **No continuous audio or video recording:** Camera/webcam capture is removed; only background-noise spike metadata, focus/tab switches, and copy/cut/paste character counts are persisted to keep storage and bandwidth lightweight.
- **Second devices are undetectable:** Using an external phone or secondary computer outside the browser session cannot be observed by client-side telemetry.

---

## Documentation

- [Visual Walkthrough & Screenshots](docs/WALKTHROUGH.md)
- [Test Case Matrix (`UC-01`–`UC-06` + Manual Rows)](docs/TEST_MATRIX.md)
- [Bug & Edge-Case Log](docs/BUG_LOG.md)
- [AI Collaboration Log](docs/AI_LOG.md)

---

## AI Usage Disclosure

I used Claude to help write this brief and Google Antigravity to generate code, tests and docs.

- **AI Chat Link:** `[INSERT_CHAT_LINK_HERE]`
- **What I Personally Reviewed or Changed:** `[INSERT_WHAT_YOU_PERSONALLY_REVIEWED_OR_CHANGED]`
