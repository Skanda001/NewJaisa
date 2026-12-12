# AI Collaboration Log

This log records every user prompt verbatim alongside a factual summary of actions taken.

---

## Prompt 1

> # Task: Build a Proctored Assessment Web App
>
> This is a take-home assignment for an "Intern – Engineering & QA" role, timeboxed to 5 hours. It is graded on code quality and architecture (30%), testing and QA (30%), product completeness (25%) and engineering discipline (15%). I have attached the assignment. It is the source of truth: if this brief conflicts with it, tell me before coding. If nothing is attached, ask for it. I must be able to explain all of the code, so keep it simple and readable.
>
> ## Hard rules
> 1. **Never change git state** (no init, add, commit, push, branch, checkout, reset, stash or merge). I handle git. Editing .gitignore is fine.
> 2. **Stack:** Next.js (App Router) and React, Node.js through route handlers, SQLite, Vitest, Playwright. JavaScript, not TypeScript. CSS Modules or plain CSS.
> 3. **Packages:** next, react, react-dom, better-sqlite3, vitest, @vitest/coverage-v8, @playwright/test and the scaffold's ESLint packages. Ask before adding anything else.
> 4. Never say something works unless you ran it. Show the real result.
> 5. Never delete, skip or weaken a test to make it pass.
> 6. npm scripts must work on Windows, macOS and Linux (no inline environment variables).
>
> ## Setup
> - Run `node -v` first. It must be 22.12 or newer; if not, stop and tell me.
> - The folder name must be lowercase, and the folder may contain only `.git`, `.gitignore` or `docs/`. Otherwise stop and tell me.
> - Scaffold with exactly:
>   `npx create-next-app@latest . --js --app --eslint --no-tailwind --no-src-dir --no-react-compiler --no-cache-components --import-alias "@/*" --agents-md --disable-git --use-npm --yes`
>   Keep `--no-cache-components`: with it on, database reads can be prerendered and frozen at build time.
> - Follow AGENTS.md and check the bundled Next.js docs before using its APIs.
> - Then: remove the Google Fonts, demo content and unused assets; add `!.env.example`, the database folder, `test-results/` and `playwright-report/` to .gitignore; make ESLint ignore `coverage/**`; configure Vitest with the `@` alias and only the `tests/` folder, so it never picks up Playwright specs; set `engines` in package.json.
>
> ## How to work
> - First reply: a short plan (folders, data model, API request and response shapes, test list, open questions). No code until I approve.
> - Build in the 10 checkpoints at the end. After each one, stop and report what you built, what you ran and its result, the files changed and a one-line commit message (`feat:`, `test:`, `docs:`, `chore:`). Wait for "continue"; I commit in between.
> - Write tests together with the code they cover.
> - Keep `docs/AI_LOG.md`: each of my messages copied word for word, followed by a short factual summary of what you did.
> - Add to `docs/BUG_LOG.md` as soon as something goes wrong.
>
> ## Architecture
> - `app/`: pages and thin route handlers (parse, validate, call a service, respond)
> - `lib/services/`: business rules, pure where possible, with the current time passed in
> - `lib/db/`: schema and parameterized queries; the only layer that touches SQLite. Open the database on first use (not at import), create its folder and tables automatically, enable WAL and foreign keys.
> - `lib/client/`: focus tracker, event queue, timer logic, API client. Keep the logic free of React so Vitest can test it.
> - `components/`: UI
> - `sessions`: id (random UUID), name, email (unique, lowercased), token_hash, consented_at, started_at, expires_at, submitted_at, code, late, score
> - `events`: session_id, client_event_id (unique per session), seq, type, client_ts, received_at, payload
> - Every page and GET route that reads the database exports `dynamic = "force-dynamic"`. Confirm they show as Dynamic (ƒ) in the build output.
>
> ## Candidate flow
> **Onboarding (`/`)**: name, email and a consent checkbox for webcam and screen monitoring (state that snapshots are simulated). Start is disabled until consent is ticked and while the request is in flight. Empty, whitespace-only or invalid values show an error and start nothing. The server checks the same, including `consent === true`. One attempt per email: a second start returns 409 with a clear message, so the clock cannot be restarted. If localStorage already holds a token or a pending submission, `/` redirects to `/assessment`. If `GET /api/sessions/me` returns 401 or 404, clear storage and return to `/`; if it reports submitted, clear storage and show the confirmation.
>
> **Workspace (`/assessment`)**: one question: "Write a JavaScript function firstUniqueChar(s) that returns the first non-repeating character, or null if there is none." Monospace editor with line numbers, Tab inserts spaces, 20,000 character limit. A "Monitoring active" badge shows the latest snapshot. Never execute candidate code.
> - **Timer:** derived from the server's expiresAt using the same server-time calculation as event stamps (never the raw computer clock), rounded up so it starts at 15:00, and re-synced when the tab becomes visible. Trigger auto-submit with a one-off `setTimeout` to the deadline, not only the display interval, because browsers throttle intervals in hidden tabs.
> - **Restore:** token and draft live in localStorage, so refreshing or reopening continues the same session and clock. Only one tab may run the workspace (Web Locks API); a second tab shows a notice and runs no timer or telemetry. Request the lock in queued mode (not `ifAvailable`) and release or abort it in effect cleanup, so React's double mount in development does not block the only tab. Check the workspace in `npm run dev` too.
> - **Submit:** a button (disabled while in flight) and auto-submit at 00:00, which disables the editor immediately.
> - **Failure:** from the first submit attempt, manual or automatic, the editor and button stay locked and the cached code is final, also after a reload. On a network or 5xx error, show a retry alert (`role="alert"`) and retry with backoff, on the `online` event and on page load. 200 or 409 means done. Any other 4xx stops retrying, keeps the cache and says so. Only one submit is in flight at a time.
> - **After submitting:** show a confirmation and clear the token and draft. Reload or Back never reopens the editor.
>
> ## Integrity telemetry
> Types: `integrity_blur`, `integrity_focus`, `clipboard_paste`, `snapshot`.
> - Combine visibilitychange and window blur/focus behind one "is away" flag, so each switch gives exactly one blur then one focus, strictly alternating, however fast.
> - A refresh is not a tab switch, but navigating away is. Keep the away state and leaving time in localStorage. On pagehide, save the time and ignore the visibilitychange that follows. On the next load of the same unsubmitted session, only if a leaving time was saved: if already away, record only the focus; else if the navigation type is `reload`, record nothing; else record a blur at the leaving time and a focus now. Then clear the saved time. The refresh e2e test uses a real reload and expects no blur.
> - Do not use `window.alert` or `confirm`, which can fire blur.
> - Paste: record character count and timestamp, not content. Record text dragged into the editor the same way, marked as a drop. Empty or unavailable clipboard data records 0 and never throws.
> - Snapshot: one at start, then every 30 seconds: a 160x120 canvas JPEG with the time drawn on it.
> - Each event has a client ID and sequence number and stays in localStorage until the server confirms it. Send batches every few seconds and when the page is hidden.
> - Run one flush at a time and keep each batch under 50 KB. After a response, remove only the acknowledged or rejected IDs from the current queue. Every request has a timeout. Store the queue and draft under the session ID.
> - To submit: stop the tracker and snapshots, wait for any running flush, send all queued events, then submit. If sending events fails three times, submit anyway.
> - `keepalive` request bodies are limited to 64 KB in total.
> - Retry only network and 5xx errors. A rejected event must never block the queue or the submission.
>
> ## API
> - `POST /api/sessions/start`: create the session, start the server clock, return token, expiresAt, serverNow
> - `POST /api/sessions/events`: Bearer token, batched events
> - `POST /api/sessions/submit`: Bearer token, finalize
> - `GET /api/reviewer/sessions`: all attempts
> - `GET /api/reviewer/sessions/:id`: one session with its event log
> - Also: `GET /api/sessions/me` (restore) and `PATCH /api/reviewer/sessions/:id/score`
>
> Server rules:
> - The server alone decides deadline, expiry and lateness; ignore client timing for those. Event times are capture times: the client stamps each event in server time (serverNow at the last sync plus `performance.now()` elapsed since), stored as client_ts next to received_at. Order the timeline by seq, which keeps counting across reloads.
> - Grace period 10 seconds. A first submission after expiresAt + grace is accepted and flagged late.
> - A second submission returns 409 and changes nothing. Make it atomic (`UPDATE ... WHERE submitted_at IS NULL`).
> - Events are accepted until submission, then 409. In a batch, store the valid events and report the rejected ones.
> - A snapshot must be a `data:image/jpeg;base64,` string under a size limit, since the reviewer's browser renders it.
> - Validate types and sizes. One JSON error shape with 400, 401, 404, 409, 413. Unknown or malformed IDs give 404, never 500.
>
> Definitions (pure functions):
> - Status: **Submitted** (including late), **Expired** (not submitted and past expiry + grace), otherwise **In-Progress**
> - Flags: more than 3 tab switches; any paste or drop over 100 characters; late submission
> - Flagged event count: blur events plus large pastes or drops
>
> ## Reviewer view
> - HTTP Basic auth in `proxy.js` for `/reviewer/:path*` and `/api/reviewer/:path*` using `REVIEWER_PASSWORD`. Deny access if unset. Provide `.env.example`.
> - `/reviewer`: name, email, status tag, score ("Not scored" until set), flagged event count.
> - `/reviewer/sessions/[id]`: code with line numbers and a small in-house syntax highlighter (React elements, no `dangerouslySetInnerHTML`); a chronological timeline with time since start (+mm:ss), paste lengths, snapshot thumbnails and flagged rows highlighted; summary flags; a 0–100 score input.
> - Show code and timeline side by side.
> - Broken JSON, an unknown type or a missing timestamp renders an "Unreadable event" row. Missing data has a fallback too: a "Missing events" row where seq skips, "No telemetry recorded" for an empty log, a placeholder for a snapshot that will not load, and "No return recorded" for a blur without a focus. The page never crashes.
>
> Design: clean, simple and consistent. System fonts, labelled inputs, visible focus, comfortable on a laptop screen.
>
> ## Testing
> - **Vitest unit:** expiry and grace boundaries, validation, payload formatting, flags (3 vs 4 switches, 100 vs 101 characters), focus tracker under rapid switching, queue retry and de-duplication, highlighter leaves the text unchanged.
> - **Vitest integration:** call route handlers against a temporary database with a controlled clock: start, events, submit, double submit, late submit, tampered payloads, corrupt stored event, reviewer auth.
> - **Playwright**, against a production build with a separate database: happy path (start → focus switch → paste → submit → reviewer verifies), empty onboarding, auto-submit at zero, offline at zero then recovery, refresh mid-test, double submit. Simulate focus changes by dispatching events. Build once, then start the servers. For expiry tests run a second server with a short `ASSESSMENT_DURATION_SECONDS` (server-only, default 900). Use a unique email per test and no fixed sleeps. Run once with `--repeat-each=3` to catch flaky tests.
> - Put the use case ID in test names ("UC-02: ..."). Every one of UC-01 to UC-06 needs an automated test.
> - Scripts: `dev`, `build`, `start`, `lint`, `test`, `test:coverage`, `test:e2e`.
>
> ## Documentation
> - `README.md`: setup from a fresh clone (including the env file and `npx playwright install chromium`); framework rationale; a Mermaid architecture diagram; test commands with real results and coverage; assumptions and trade-offs; known limitations (client telemetry can be blocked or spoofed, snapshots are simulated, a second device is undetectable); AI usage disclosure: I used Claude to help write this brief and Google Antigravity to generate code, tests and docs. Leave placeholders for the chat link and for what I personally reviewed or changed. Do not claim I reviewed anything.
> - `docs/TEST_MATRIX.md`: ID, use case, area, steps, expected, result, automated test. Cover functional, security and edge cases, including refresh mid-test, offline recovery, payload tampering, double submit, two tabs, drag and drop, and a changed computer clock. Mark "Pass" only for what was run; leave manual-only rows (8 at most) "Not run" for me.
> - `docs/BUG_LOG.md`: at least 3 entries with symptom, root cause, fix and covering test. Label each "bug found" or "edge case designed for". Never invent a bug.
> - `docs/WALKTHROUGH.md`: visual guide to every candidate and reviewer screen, with screenshots generated by a Playwright script into `docs/screenshots/`, separate from `test:e2e`.
>
> ## Checkpoints
> 1. Scaffold, configuration, cleanup
> 2. Database layer and business rules, with unit tests
> 3. API routes, with integration tests
> 4. Onboarding, editor and timer
> 5. Telemetry
> 6. Submission, offline retry, restore
> 7. Reviewer auth and roster
> 8. Session audit view
> 9. Playwright suite
> 10. Docs, screenshots and final audit: show evidence for each of UC-01 to UC-06; copy the project (without node_modules, .next, database or local env files) to a temporary folder and follow the README exactly; then run lint, tests, end-to-end tests and build, and report the real results.
>
> Pace for 5 hours: finish checkpoints 1–3 by 1:00, 4–6 by 2:15, 7–8 by 3:00, 9 by 3:45 and 10 by 4:15. The last 45 minutes are mine, to run the manual test rows and read the code. If we fall behind, simplify visual polish, the highlighter, the monitoring badge and the single-tab lock, in that order. Never cut a use case, the tests or the required docs.

**Summary:** Checked `node -v` (`v26.7.0`) and workspace directory contents. Reported two pre-flight blockers before writing any code: missing attached assignment document and uppercase workspace folder name (`New_jaisa`).

---

## Prompt 2

> https://docs.google.com/document/d/1tC_F9ccAv60MsMc2z_HRqFLm3dxl0Hqg5ThkrQCwbjo/edit?pli=1&tab=t.0

**Summary:** Fetched the Google Doc assignment text via its plain-text export endpoint, compared it against the brief (confirmed no hard conflicts), and replied with the proposed folder structure, SQLite schema, API shapes, test list, and open questions for approval.

---

## Prompt 3

> lower case done

**Summary:** Verified that the directory on disk was renamed to `new_jaisa` and asked for final confirmation of the plan before starting Checkpoint 1.

---

## Prompt 4

> if it is following the given assignment pdf continue

**Summary:** Executed **Checkpoint 1**:
- Scaffolded the Next.js 16.5.1 App Router JavaScript project (`create-next-app`) with `--no-cache-components` and `--agents-md`.
- Installed `better-sqlite3`, `vitest`, `@vitest/coverage-v8`, and `@playwright/test`.
- Verified `better-sqlite3` loads cleanly on Node v26.7.0 and reviewed bundled Next.js 16 docs (`proxy.md`, `route.md`, `serverExternalPackages.md`).
- Removed default Google Fonts (`Geist`, `Geist_Mono`), demo SVGs in `public/`, and template page styling; replaced `app/layout.js`, `app/page.js`, and `app/globals.css` with clean system-font scaffolding.
- Updated `.gitignore` (`!.env.example`, `/data/`, `*.db*`, `/test-results/`, `/playwright-report/`), `eslint.config.mjs` (ignore `coverage/**` and Playwright output), `vitest.config.mjs` (`@` alias, `tests/unit` & `tests/integration` only), `package.json` (`engines` and npm scripts), and `.env.example`.

---

## Prompt 5

> continue

**Summary:** Executed **Checkpoint 2** (Database layer, business rules, and unit tests):
- Implemented `lib/db/index.js` (lazy SQLite initialization on first use, auto-creates directories and schema, WAL mode, foreign keys, busy timeout) and `lib/db/queries.js` (parameterized queries, atomic submission, idempotent event batch insert).
- Implemented `lib/services/constants.js`, `lib/services/auth.js` (token generation/hashing, Bearer extraction, constant-time Basic Auth verification), `lib/services/validation.js` (onboarding, code length, score, telemetry event & JPEG snapshot validation), `lib/services/assessment.js` (duration/grace/status rules, telemetry timeline analysis with unreadable/missing/unreturned-blur fallbacks, flag heuristics), `lib/services/highlighter.js` (lossless JavaScript tokenizer), and `lib/services/sessions.js` (session service orchestration).
- Added unit tests in `tests/unit/db.test.js`, `tests/unit/validation.test.js`, `tests/unit/assessment.test.js`, and `tests/unit/auth-and-highlighter.test.js`.
- Ran `npm run test:coverage` (4 files, 12 tests passed) and `npm run lint` (0 errors).

---

## Prompt 6

> continue

**Summary:** Executed **Checkpoint 3** (API routes and integration tests):
- Added `lib/services/http.js` for uniform JSON error formatting, body size limiting (`413`), Bearer token extraction, and HTTP Basic auth verification (`REVIEWER_PASSWORD`).
- Implemented candidate routes: `POST /api/sessions/start`, `GET /api/sessions/me` (`dynamic = "force-dynamic"`), `POST /api/sessions/events` (64 KB batch limit, partial acceptance/rejection), and `POST /api/sessions/submit` (atomic single submission).
- Implemented reviewer routes: `GET /api/reviewer/sessions` (`dynamic = "force-dynamic"`), `GET /api/reviewer/sessions/[id]` (`dynamic = "force-dynamic"`), and `PATCH /api/reviewer/sessions/[id]/score`.
- Added `/*turbopackIgnore: true*/` in `lib/db/index.js` after `next build` reported a whole-project dynamic filesystem tracing warning.
- Added `tests/integration/api-routes.test.js` covering start, restore, batch/tampered events, 413 payload limit, grace/late submit, double submit 409, reviewer auth, corrupt stored telemetry, malformed IDs, and score updates.
- Ran `npm run test:coverage` (5 files, 16 tests passed; 90.19% statement coverage), `npm run lint` (0 errors), and `npm run build` (0 warnings; all API routes marked Dynamic `ƒ`).

---

## Prompt 7

> continue

**Summary:** Executed **Checkpoint 4** (Onboarding, editor, and timer):
- Built React-free client modules in `lib/client/`: `storage.js` (per-session localStorage management), `clock.js` (`serverNow + performance.now()` clock math, rounded-up `mm:ss` formatting, one-off `setTimeout` deadline scheduling), `api.js` (fetch client with timeout, `keepalive`, and `ApiError`), and `lock.js` (Web Locks API in queued mode with StrictMode cleanup release and multi-tab blocked callback).
- Built UI components and pages: `components/OnboardingForm.jsx` (+ CSS module) on `app/page.js`, and `components/CodeEditor.jsx` + `components/AssessmentWorkspace.jsx` (+ CSS modules) on `app/assessment/page.js`.
- Refactored `OnboardingForm.jsx` to use `useSyncExternalStore` after ESLint `react-hooks/set-state-in-effect` flagged synchronous state initialization in `useEffect`.
- Added unit tests in `tests/unit/client-core.test.js` covering clock math, deadline timer, storage cleanup, Web Lock StrictMode re-acquisition & second-tab blocking, and `ApiError` handling.
- Ran `npm run lint` (0 errors), `npm run test:coverage` (6 files, 21 tests passed), `npm run build` (0 warnings), and verified the live `npm run dev` flow in the browser (`/` → start → `/assessment` with editor, Tab indentation, timer, and no false multi-tab lock).

---

## Prompt 8

> continue
> keep the name as TestX

**Summary:** Executed **Checkpoint 5** (Telemetry) and applied `TestX` app branding:
- Implemented React-free client telemetry modules in `lib/client/`: `focusTracker.js` (unified `isAway` state machine combining `blur`/`focus`/`visibilitychange`, plus `pagehide`/`pageshow` and reload vs navigation handling), `clipboard.js` (paste and drag-and-drop length extraction without content, returning `0` safely on empty/unavailable data), `snapshot.js` (`160x120` JPEG canvas capture with timestamp drawn on it), and `eventQueue.js` (per-session `localStorage` queue with `<50 KB` batching, single-flight flush, ID-based cleanup, 4xx isolation, and 3-attempt pre-submit flush cap).
- Wired focus/visibility/pagehide/paste/drop listeners, 30s snapshot capture, 4s batch flush, hidden-tab `keepalive` flush, and live snapshot thumbnail in the `"Monitoring active"` badge inside `components/AssessmentWorkspace.jsx`.
- Applied `TestX` branding across `app/layout.js`, `components/OnboardingForm.jsx`, and `components/AssessmentWorkspace.jsx` (keeping npm package name `new_jaisa` lowercase per setup rules).
- Added unit tests in `tests/unit/telemetry.test.js` covering focus alternation, reload vs navigation, clipboard/drop zero/throw safety, canvas snapshot, queue batching, single-flight concurrency, in-flight append preservation, and 3-retry cap.
- Ran `npm run lint` (0 errors), `npm run test:coverage` (7 files, 26 tests passed), and `npm run build` (0 warnings).

---

## Prompt 9

> continue

**Summary:** Executed **Checkpoint 6** (Submission, offline retry, and restore):
- Implemented `lib/client/submission.js` (`createSubmitManager`, `computeBackoffMs`) enforcing single-flight submission, persistent `pendingSubmit` caching from the first submit attempt, pre-submit telemetry flush, exponential backoff on network/5xx errors, `online` retry trigger, `200`/`409` completion cleanup, and permanent retry halt (preserving cache) on non-409 4xx responses.
- Updated `lib/client/storage.js` (`hasActiveOrPendingSession`) and `components/AssessmentWorkspace.jsx` so manual submit, deadline auto-submit, and page reloads lock the editor/button with the cached final code, skip telemetry if already pending submission, show a `role="alert"` retry banner, recover on `online` / reload, and prevent Back/bfcache reopening after submission.
- Added unit tests in `tests/unit/submission.test.js` covering exponential backoff, `online` recovery, `409` idempotent completion, non-409 `4xx` stop + cache preservation, and single-flight concurrency.
- Ran `npm run lint` (0 errors), `npm run test:coverage` (8 files, 29 tests passed), and `npm run build` (0 warnings).

---

## Prompt 10

> continue

**Summary:** Executed **Checkpoint 7** (Reviewer auth and roster):
- Added `proxy.js` protecting `/reviewer/:path*` and `/api/reviewer/:path*` with HTTP Basic authentication against `REVIEWER_PASSWORD` (denying all access if unset), returning `401` with `WWW-Authenticate` header (JSON for `/api/reviewer/*`, plain text for `/reviewer/*`).
- Built `app/reviewer/page.js` (`dynamic = "force-dynamic"`) and `components/ReviewerRoster.jsx` (+ CSS module) listing candidate name, email, status badge (`In-Progress`, `Submitted`, `Expired`, plus `(Late)` tag), score (`"Not scored"` until set), flagged event count, summary counts, and link to `/reviewer/sessions/[id]`.
- Resolved an ESLint `react-hooks/purity` error in `app/reviewer/page.js` by relying on `listReviewerSessions()`'s default timestamp parameter instead of calling `Date.now()` inside the component render body.
- Added integration tests in `tests/integration/proxy-auth.test.js` covering `proxy.js` auth enforcement and `listReviewerSessions` status/score/flag aggregation.
- Ran `npm run lint` (0 errors), `npm run test:coverage` (9 files, 31 tests passed; `proxy.js` 100% covered), and `npm run build` (`/reviewer` marked `ƒ (Dynamic)` and `ƒ Proxy (Middleware)` active).

---

## Prompt 11

> continue

**Summary:** Executed **Checkpoint 8** (Session audit view):
- Built `components/HighlightedCode.jsx` (+ CSS module) rendering line-numbered JavaScript code using React elements from `tokenizeJavaScriptLines` without `dangerouslySetInnerHTML`.
- Built `components/SnapshotThumbnail.jsx` (client `<img>` error fallback to `"Snapshot unavailable"`), `components/ScoreForm.jsx` (client `0–100` validation and `PATCH /api/reviewer/sessions/[id]/score` submission), and `components/SessionAuditView.jsx` (+ CSS module) displaying summary flags, score form, and side-by-side code and chronological timeline (`+mm:ss` offsets, paste/drop lengths, snapshot thumbnails, highlighted flagged rows, `"Missing events"`, `"Unreadable event"`, `"No telemetry recorded"`, and `"No return recorded"`).
- Added `app/reviewer/sessions/[id]/page.js` (`dynamic = "force-dynamic"`, awaiting `params` and triggering `notFound()` on unknown/malformed IDs) and `app/reviewer/sessions/[id]/not-found.js`.
- Ran `npm run lint` (0 errors), `npm run test:coverage` (9 files, 31 tests passed), and `npm run build` (`/reviewer/sessions/[id]` marked `ƒ (Dynamic)`).

---

## Prompt 12

> continue

**Summary:** Executed **Checkpoint 9** (Playwright end-to-end suite):
- Installed Playwright Chromium browser (`v1259`) and configured `playwright.config.mjs` + `tests/e2e/global-setup.mjs` + `tests/e2e/constants.cjs` to run two production `next start` servers (`3101` with `900s` duration + `./data/e2e-main.db`, and `3102` with `6s` duration + `./data/e2e-short.db`).
- Implemented `tests/e2e/assessment.spec.js` covering `UC-01` through `UC-06`: invalid/empty onboarding, happy path (`start` → `Tab` indent → `blur`/`focus` → `paste` >100 chars → `submit` → Basic-auth reviewer verification & scoring), mid-test `reload` without spurious blur, double submit `409` & Back/Reload protection, hard expiration auto-submit at `00:00`, and offline-at-zero lock + `online` recovery.
- Caught and fixed a real race bug in `components/CodeEditor.jsx`: moved `Tab` caret restoration from async `requestAnimationFrame` to synchronous `useLayoutEffect` (logged in `docs/BUG_LOG.md`), and filtered the Playwright alert locator past Next.js's built-in `__next-route-announcer__`.
- Ran `npm run build` (0 warnings), `npm run test:e2e` (6/6 passed in 23.2s), `npm run test:e2e -- --repeat-each=3` (18/18 passed in 1.0m), `npm run lint` (0 errors), and `npm run test` (9 files, 31 tests passed; E2E specs excluded from Vitest).

---

## Prompt 13

> continue

**Summary:** Executed **Checkpoint 10** (Documentation, walkthrough screenshots, clean-clone audit, and final verification):
- Added `scripts/capture-screenshots.mjs` (separate from `test:e2e`) and generated 6 walkthrough PNGs in `docs/screenshots/` (`01-onboarding.png` through `06-reviewer-audit.png`).
- Completed `docs/WALKTHROUGH.md`, `docs/TEST_MATRIX.md` (20 automated `Pass` rows across `UC-01`–`UC-06` + 6 manual `Not run` rows), `docs/BUG_LOG.md` (6 entries covering bugs found and edge cases designed for), and `README.md` (fresh-clone setup, Mermaid architecture diagram, rationale, verified commands/coverage, trade-offs, limitations, and AI disclosure placeholders).
- Clean temporary-folder clone audit caught a fresh-install `node-gyp rebuild` failure on `better-sqlite3@13.2.0` when `package-lock.json` omitted `"gypfile": false`; added `.npmrc` (`ignore-scripts=true`), logged Entry 6 in `docs/BUG_LOG.md`, updated `README.md`, and re-verified the clean temp-folder audit (`npm install`, `playwright install chromium`, `npm run lint`, `npm run test`, `npm run build`, `npm run test:e2e`) with all steps exiting `0`.
- Ran final workspace verification: `npm run lint` (0 errors), `npm run test:coverage` (9 files, 31 tests passed; `84.01%` statements), `npm run build` (0 warnings; DB pages/routes marked `ƒ Dynamic`), and `npm run test:e2e` (6/6 passed in `24.1s`).

---

## Prompt 14

> is it completely done

**Summary:** Verified final workspace file tree against all 10 checkpoints and confirmed all engineering, testing, screenshot, and documentation deliverables are complete; summarized the remaining human-only submission items (git commits, 6 manual test rows in `docs/TEST_MATRIX.md`, `README.md` AI disclosure placeholders, and local `.env.local` setup if running locally).

---

## Prompt 15

> demo

**Summary:** Started a production server on `http://localhost:3000` (with `DATABASE_PATH=./data/demo.db` and `REVIEWER_PASSWORD=demo-password`) outside the sandbox and ran a live browser demo session (`Demo Candidate` / `demo-candidate@example.com`) through onboarding, code editing, focus switch telemetry, submission confirmation, and return to `/`, leaving the server running for interactive candidate and reviewer exploration.

---

## Prompt 16

> The monitoring part is not procper check with the requirements

**Summary:** Audited all monitoring requirements across the Google Doc and brief, identified three monitoring UX and scheduling gaps, and fixed them:
- Replaced the tiny `40x30` dark snapshot thumbnail in `components/AssessmentWorkspace.jsx` / `AssessmentWorkspace.module.css` with a legible `96x72` snapshot preview inside the `"Monitoring active"` badge plus a `"Simulated • <time> (30s)"` timestamp readout.
- Updated `lib/client/snapshot.js` to draw a high-contrast `160x120` frame with local `HH:MM:SS` time matching the reviewer audit clock.
- Added `getLastSnapshot` / `setLastSnapshot` in `lib/client/storage.js` so refreshing `/assessment` restores the cached snapshot badge and preserves the 30-second capture schedule instead of emitting an extra snapshot on reload.
- Added snapshot storage assertions in `tests/unit/client-core.test.js`, refreshed `docs/screenshots/`, and re-ran `npm run lint` (0 errors), `npm run test:coverage` (9 files, 31 passed), `npm run build` (0 warnings), and `npm run test:e2e` (6/6 passed).

---

## Prompt 17

> where is the db

**Summary:** Reported the exact SQLite database paths inside `data/` (`demo.db` for the demo server, `e2e-main.db` / `e2e-short.db` for Playwright E2E, and default `./data/assessment.db`).

---

## Prompt 18

> Two important things

---

## Prompt 19

> i want real camera monitoring
> not synthetic
> also implement background noise ,webcam monitor,copy paste and every sessions log should be seperate

---

## Prompt 20

> yes move on

**Summary:** Upgraded monitoring to real webcam + microphone proctoring, copy/paste telemetry, and isolated per-session logs:
- Replaced simulated snapshots with real `navigator.mediaDevices.getUserMedia({ video: true, audio: true })` verification at onboarding and live `<video>` webcam monitoring + `160x120` JPEG frame capture (`lib/client/snapshot.js`).
- Added Web Audio API `AnalyserNode` background noise monitoring (`lib/client/audioMonitor.js`) with sustain + cooldown gating, live mic level meter in `AssessmentWorkspace.jsx`, `background_noise` telemetry validation, and reviewer timeline/flag integration.
- Added `clipboard_copy` (`copy` / `cut`) capture alongside `clipboard_paste` (`paste` / `drop`) in `lib/client/clipboard.js`, `components/CodeEditor.jsx`, and `components/AssessmentWorkspace.jsx`.
- Added isolated per-session `.jsonl` log files (`lib/db/sessionLogs.js` in `data/<dbBase>-logs/<sessionId>.jsonl`) and `GET /api/reviewer/sessions/[id]/log` with Basic Auth + download link in `components/SessionAuditView.jsx`.
- Updated `playwright.config.mjs` with Chromium fake media stream flags (`--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream`), expanded unit/integration/E2E tests (`33` Vitest tests, `6` Playwright tests), refreshed `docs/screenshots/`, and updated `README.md`, `docs/WALKTHROUGH.md`, and `docs/TEST_MATRIX.md`.

---

## Prompt 21

> is it done

---

## Prompt 22

> demo

**Summary:** Verified the live demo server (`http://localhost:3000` with `DATABASE_PATH=./data/demo.db` and `REVIEWER_PASSWORD=demo-password`) is running outside the sandbox and ready for interactive candidate and reviewer walkthroughs.

---

## Prompt 23

> run server

**Summary:** Verified the background production server (`http://localhost:3000`) is running outside the sandbox and provided direct access URLs plus the local terminal commands (`npm run start` / `npm run dev`).

---

## Prompt 24

> where is the reviewers view/

**Summary:** Provided the live reviewer portal URLs (`/reviewer` and `/reviewer/sessions/[id]`), Basic Auth credentials for the running demo server, and file links to the reviewer routes and components.

---

## Prompt 25

> make it available on the dashboard at login and also dont ask for session id and just show the history of test and their required summary /reort

**Summary:** Added a direct **Reviewer Dashboard →** link on `/` (`components/OnboardingForm.jsx`) and upgraded `/reviewer` (`lib/db/queries.js`, `lib/services/sessions.js`, `components/ReviewerRoster.jsx`) to display the full candidate test history, integrity summary metrics (`Blurs`, `Large Pastes`, `Copies`, `Noise`), threshold flags, inline expandable **Quick Report** preview (submitted code + details without needing a session ID), **View Audit**, and **Download Log (`.jsonl`)** links; updated `tests/e2e/assessment.spec.js` and `scripts/capture-screenshots.mjs`, verified `lint`, `test:coverage` (`33` passed), `build` (`0` warnings), `test:e2e` (`6/6` passed), and restarted the live demo server on `http://localhost:3000`.

---

## Prompt 26

> remove camera monitoring

**Summary:** Removed all camera/webcam monitoring from client proctoring while retaining microphone background-noise monitoring, focus switching, clipboard copy/cut/paste telemetry, and isolated per-session logs:
- Deleted `lib/client/snapshot.js`, removed `getLastSnapshot`/`setLastSnapshot` from `lib/client/storage.js`, added `requestMicrophoneStream`/`stopMediaStream` (`getUserMedia({ audio: true })`) to `lib/client/audioMonitor.js`, and updated `components/OnboardingForm.jsx`, `components/AssessmentWorkspace.jsx`, `components/AssessmentWorkspace.module.css`, and `lib/services/validation.js` to degrade gracefully without blocking on camera/mic permissions.
- Updated `playwright.config.mjs`, `tests/unit/client-core.test.js`, `tests/unit/telemetry.test.js`, `tests/e2e/assessment.spec.js`, `scripts/capture-screenshots.mjs`, `README.md`, `docs/WALKTHROUGH.md`, and `docs/TEST_MATRIX.md`.

---

## Prompt 27

> uses similar ui

**Summary:** Redesigned the TestX interface across candidate and reviewer views around the dark-navy (`#070b14`) and electric-blue (`#3b82f6`) theme with a persistent **Light / Dark** toggle (`components/ThemeToggle.jsx`, `app/globals.css`):
- Rebuilt `components/OnboardingForm.jsx` and `components/OnboardingForm.module.css` with top navigation (`TestX`, section links, Light/Dark switcher, `Sign In`, `Get Started`), centered hero (`Conduct Exams. Securely. Smartly.`), `Start as Candidate →` and `Reviewer Dashboard →` actions, Candidate Onboarding check-in card, and bottom capability cards.
- Updated `components/AssessmentWorkspace.jsx`, `components/AssessmentWorkspace.module.css`, `components/CodeEditor.module.css`, `components/ReviewerRoster.jsx`, `components/ReviewerRoster.module.css`, `components/SessionAuditView.jsx`, `components/SessionAuditView.module.css`, `components/HighlightedCode.module.css`, and `docs/WALKTHROUGH.md` to share the dark-first CSS variable design system and regenerated `docs/screenshots/`.
- Verified `npm run lint` (`0` errors), `npm run test:coverage` (`9` files, `33` passed; `81.96%` statements), `npm run build` (`0` warnings, all DB routes `ƒ Dynamic`), and `npm run test:e2e -- --repeat-each=3` (`18/18` passed).

---

## Prompt 28

> ok now add camera monitoring 
> dont show it to the user just record flags and then show it with proof to the reviewer
> take camera access
> reviewer need the pics of violation

**Summary:** Implemented silent camera access verification and violation-triggered photographic proof without exposing any camera preview or snapshots to the candidate:
- Added `lib/client/cameraMonitor.js` (`requestCameraAndMicStream` with video-only fallback when no mic exists, `analyzeFrameLuminance` and `probeVideoFrameBlocked` for covered/dark lens detection, and `captureProofSnapshot` drawing `320x240` offscreen JPEG proof frames with timestamp + violation reason overlay) and removed duplicate stream helpers from `lib/client/audioMonitor.js`.
- Updated `components/OnboardingForm.jsx` to verify camera access via `getUserMedia` before starting the server timer, and updated `components/AssessmentWorkspace.jsx` & `AssessmentWorkspace.module.css` to attach an invisible offscreen `<video>` element (`opacity: 0.001`, `left: -9999px`) that captures silent violation proof frames on `integrity_blur` (`tab_switch`), `integrity_focus` (`tab_return`), `>100` char paste/drop/copy (`large_paste` / `large_copy`), sustained `background_noise`, track loss (`camera_unavailable`), and dark/occluded frames (`camera_blocked`).
- Updated `lib/services/validation.js`, `lib/services/assessment.js`, `lib/services/sessions.js`, `components/ReviewerRoster.jsx`, and `components/SessionAuditView.jsx` to extract `violationProofs` without double-counting attached triggers and display them in both `/reviewer` (**Proof Pics** + expandable **Quick Report** gallery) and `/reviewer/sessions/[id]` (**Violation Camera Proof** gallery + amber timeline cards).
- Updated unit, integration, and Playwright E2E tests (`playwright.config.mjs`, `tests/unit/telemetry.test.js`, `tests/unit/validation.test.js`, `tests/unit/assessment.test.js`, `tests/integration/api-routes.test.js`, `tests/e2e/assessment.spec.js`), regenerated `docs/screenshots/`, updated `README.md`, `docs/WALKTHROUGH.md`, and `docs/TEST_MATRIX.md`, and verified `npm run lint` (`0` errors), `npm run test:coverage` (`9` files, `33` passed; `80.85%` statements, `70.47%` branches, `82.22%` functions), `npm run build` (`0` warnings), and `npm run test:e2e -- --repeat-each=3` (`18/18` passed).

---

## Prompt 29

> add external device detection also

**Summary:** Added client-side external display and peripheral device detection paired with silent violation proof capture and reviewer reporting:
- Created `lib/client/deviceMonitor.js` (`checkExtendedDisplay`, `classifyMediaDevices`, `diffConnectedDevices`, `createExternalDeviceMonitor`) to detect secondary/extended displays (`screen.isExtended` & `change` events), hot-plugged audio/video hardware (`navigator.mediaDevices` `devicechange` diffing with cooldown/deduplication), virtual camera/audio drivers (`OBS`, `DroidCam`, `ManyCam`, `VB-Cable`, `VoiceMeeter`, etc.), multi-camera setups, external Bluetooth/HDMI peripherals, and WebUSB/WebHID `connect` events.
- Added `"external_device"` to `EVENT_TYPES` (`lib/services/constants.js`), payload validation (`lib/services/validation.js`), and analysis/flag rules (`lib/services/assessment.js` tracking `externalDeviceCount`, `EXTERNAL_DEVICE` flag, and `External Device / Display` proof reason label).
- Wired silent detection into `components/AssessmentWorkspace.jsx` (recording both `external_device` telemetry and a silent camera proof pic), updated consent copy in `components/OnboardingForm.jsx`, and displayed `Devices` / `External Devices` metrics + timeline entries in `components/ReviewerRoster.jsx` and `components/SessionAuditView.jsx`.
- Added unit, integration, and a 7th Playwright E2E test covering external display + Bluetooth device hot-plug verification (`npm run lint`: `0` errors; `npm run test:coverage`: `9` files, `34` passed with `80.91%` statements / `69.67%` branches / `81%` functions; `npm run build`: `0` warnings; `npm run test:e2e -- --repeat-each=3`: `21/21` passed), refreshed screenshots, and updated docs.

---

## Prompt 30

> phone detection is not working aslso no proof of violation for the reviewer

**Summary:** Investigated live session logs (`data/demo-logs/*.jsonl`), identified that holding a phone in front of the webcam triggered zero events because of off-viewport `<video>` placement (`left: -9999px`) and lack of camera visual anomaly detection, and resolved both gaps without adding unapproved packages:
- Moved `.hiddenCameraFeed` in `components/AssessmentWorkspace.module.css` inside the viewport (`right: 0; bottom: 0; width: 2px; height: 2px; opacity: 0.001; z-index: -1`) so Chrome continuously decodes live frames invisibly.
- Added `8x6` spatial camera grid anomaly detection in `lib/client/cameraMonitor.js` (`computeFrameGrid`, `evaluateCameraGridAnomaly`, `inspectCameraFrame`) running every `1s` in `components/AssessmentWorkspace.jsx` (after a 1s auto-exposure warm-up) to detect glowing phone/screen glare (`phone_screen_glare`), sustained held object/device occlusions (`camera_device_object`), and covered lenses (`camera_blocked`), automatically capturing `320x240` Violation Camera Proof photos.
- Added immediate inline violation proof thumbnail strips directly in flagged `/reviewer` rows (`components/ReviewerRoster.jsx`, `components/ReviewerRoster.module.css`) so reviewers see proof photos immediately on the dashboard in addition to Quick Report and `/reviewer/sessions/[id]`.
- Added unit tests and an 8th Playwright E2E test using `canvas.captureStream()` (`tests/unit/telemetry.test.js`, `tests/e2e/assessment.spec.js`), documented Bug Entry 7 (`docs/BUG_LOG.md`), refreshed screenshots, and verified `npm run lint` (`0` errors), `npm run test:coverage` (`9` files, `34` passed; `80.33%` statements), `npm run build` (`0` warnings), and `npm run test:e2e -- --repeat-each=3` (`24/24` passed).

---

## Prompt 31

> also change questions randomly like leetcode side by side
> use test case check for the code lik e leetcode

**Summary:** Upgraded TestX to assign random coding problems per session in a LeetCode-style side-by-side workspace with sandboxed client-side test-case verification:
- Created `lib/services/questions.js` with a 5-problem JavaScript question bank (`first-unique-char`, `two-sum`, `valid-palindrome`, `valid-anagram`, `max-subarray`), each with prompt descriptions, examples, constraints, starter code, and 5 test cases (3 sample + 2 hidden), plus `pickRandomQuestion`, `getQuestionById`, `deepEqual`, and `formatTestValue`.
- Updated SQLite schema & migrations (`lib/db/index.js`, `lib/db/queries.js`), API validation (`lib/services/validation.js`), and session services (`lib/services/sessions.js`) to store and restore `question_id` and structured `test_summary` JSON per session while preserving backwards compatibility.
- Built `lib/client/codeRunner.js` (`runQuestionTestCases`, `buildTestRunSummary`, `evaluateCasesPure`) executing candidate code in an ephemeral opaque-origin `<iframe sandbox="allow-scripts">` with a `1500ms` infinite-loop kill switch and zero access to parent storage, tokens, or Node.js.
- Redesigned `/assessment` (`components/AssessmentWorkspace.jsx`, `components/AssessmentWorkspace.module.css`, `components/CodeEditor.module.css`) into a responsive side-by-side split view (left: **Description** and **Test Cases** tabs with Case 1–3 + Hidden 1–2 pills, verdict banner, stdout, expected vs actual output; right: syntax/line-numbered editor + **Run Tests** button) and added assigned problem + test verdict pills/headers in `components/ReviewerRoster.jsx` and `components/SessionAuditView.jsx`.
- Added `tests/unit/questions-and-runner.test.js`, DB migration & route integration tests (`tests/unit/db.test.js`, `tests/integration/api-routes.test.js`), and updated/expanded Playwright E2E specs (`tests/e2e/assessment.spec.js`), refreshed screenshots (`scripts/capture-screenshots.mjs`), updated docs, and verified `npm run lint` (`0` errors), `npm run test:coverage` (`10` files, `37` passed; `80.44%` statements), `npm run build` (`0` warnings), and `npm run test:e2e -- --repeat-each=3` (`27/27` passed).

---

## Prompt 32

> the only thing to be done is mobile detection
> do that quickly

**Summary:** Upgraded mobile phone detection across camera computer vision, peripheral hardware detection, workspace polling, and reviewer proof reporting:
- Upgraded `lib/client/cameraMonitor.js` (`computeRichFrameGrid`, `detectMobilePhoneInRichGrid`, `inspectCameraFrame`) with a `16x12` multi-feature spatial analyzer measuring luminance, cool OLED/LCD screen backlight bias (`B - R`), and horizontal/vertical bezel edge contrast alongside 4-connected region clustering — catching lit screens (`phone_screen_glare`), dark-mode/matte phones (`mobile_phone_detected`), and self-framed backlit phone screens while freezing baseline adaptation during localized changes and ignoring natural warm skin drift.
- Fixed the workspace subtype ping-pong reset bug in `components/AssessmentWorkspace.jsx` by debouncing on `scan.kind`, tightened camera scanning to `500ms` (with immediate trigger on large backlit screen glare and `10s` repeat proof cooldown), and recorded `mobile_phone` proof photos.
- Added `MOBILE_DEVICE_RE` (`iPhone`, `Android`, `Pixel`, `Galaxy`, `Samsung`, `OnePlus`, `Xiaomi`, `Continuity Camera`, `Phone Link`, etc.) in `lib/client/deviceMonitor.js` to catch plugged-in or paired mobile phones as `mobile_phone_device`.
- Updated `lib/services/assessment.js`, `components/ReviewerRoster.jsx`, and `components/SessionAuditView.jsx` to track `mobileCount`, emit `MOBILE_PHONE_DETECTED` (`"Mobile phone detected"`), render `"Mobile Phone Detected"` on camera proof cards, and display `Mobile Phones` counts in roster & audit views.
- Expanded `tests/unit/telemetry.test.js`, `tests/unit/assessment.test.js`, and added a 10th Playwright E2E test for dark-mode matte phone detection (`tests/e2e/assessment.spec.js`); verified `npm run lint` (`0` errors), `npm run test:coverage` (`10` files, `37` passed; `81.74%` statements / `80.39%` `cameraMonitor.js`), `npm run build` (`0` warnings), and `npm run test:e2e -- --repeat-each=3` (`30/30` passed).

---

## Prompt 33

> good but for everything its showing face detected
> check that
> only if mobile is present then tag
> else the last soln was good as it was showing tab switch,copy and all
> improve this fast

**Summary:** Eliminated false-positive mobile/face flags in camera phone detection while keeping real mobile detection, tab-switch, clipboard, noise, and external device proofs accurate:
- Removed the loose `8x6` fallback inside `inspectCameraFrame` (`lib/client/cameraMonitor.js`) so minor posture shifts or leaning near bright room walls no longer fall back into whole-region object triggers.
- Tightened `detectMobilePhoneInRichGrid` (`inspectClusterSurroundings`) to exclude warm skin coloration (`cool < -10`), reject uncovered static walls/hair shifts (`similarBaseRatio >= 0.25` and insufficient interior-vs-outer contrast), require compact rectangular geometry (`fillRatio >= 0.6` for glowing screens and `>= 0.72` with `aspect <= 3.5` and sharp `>= 10` perimeter edge gradients for dark matte phones), and require `inCool >= 6 && inLuma >= 195` on dark-bezel static screen checks.
- Required `2` consecutive `500ms` frames for screen glare and `3` consecutive frames for dark handheld objects in `components/AssessmentWorkspace.jsx` (`requiredFrames` with `15s` cooldown) to prevent single-frame glints from triggering false flags.
- Added anti-false-positive unit tests in `tests/unit/telemetry.test.js` (warm face sway + leaning away from white wall return `null`) and verified `npm run lint` (`0` errors), `npm run test:coverage` (`10` files, `37` passed; `82.16%` statements / `82.55%` `cameraMonitor.js`), `npm run build` (`0` warnings), and `npm run test:e2e -- --repeat-each=3` (`30/30` passed).

---

## Prompt 34

> use face ,mobile detection models if needed
> or image ,mobile face detection models

**Summary:** Asked for confirmation under Hard Rule 3, installed `@mediapipe/tasks-vision`, bundled offline WASM & TFLite models locally (`public/mediapipe/wasm/`, `public/models/blaze_face_short_range.tflite`, `public/models/efficientdet_lite0.tflite`), and integrated real ML object & face monitoring:
- Created `lib/client/visionModels.js` (`createVisionModelScanner`, `evaluateMlCameraSignals`, `extractFaceBoxes`, `extractPhoneDetections`) running MediaPipe `FaceDetector` and `ObjectDetector` (`"cell phone"`, `"person"`) offline on the client (`CPU` delegate, `IMAGE` mode per scanned frame) without breaking SSR or headless tests.
- Updated `lib/client/cameraMonitor.js` (`buildFaceCellMask`, `detectMobilePhoneInRichGrid`, `inspectCameraFrame`) so detected ML face boxes mask out CV glare checks and skip dark-object fallback once real faces are active (`ObjectDetector` directly classifies `"cell phone"` while keeping synthetic canvas E2E compatibility).
- Added `"face_violation"` telemetry event support across `lib/services/constants.js`, `lib/services/validation.js`, `lib/services/assessment.js` (`faceIssueCount`, `FACE_VIOLATION` flag, `multiple_faces` & `face_absent` proof labels), `components/AssessmentWorkspace.jsx`, `components/ReviewerRoster.jsx`, and `components/SessionAuditView.jsx`, and ignored vendored Emscripten glue in `eslint.config.mjs`.
- Added unit tests (`tests/unit/telemetry.test.js`, `tests/unit/validation.test.js`, `tests/unit/assessment.test.js`) and an 11th Playwright E2E spec confirming local `.wasm` & `.tflite` assets load `200 OK` without page errors (`npm run lint`: `0` errors; `npm run test:coverage`: `10` files, `37` passed, `82.65%` statements; `npm run build`: `0` warnings; `npm run test:e2e -- --repeat-each=3`: `33/33` passed).

---

## Prompt 35

> do it neatly now
> i have deleted the edited code
> add pop up if microphone disabled
> ask for permisiion at the start
> full screen
> add other languages than js
> report download using filter in reviewers ui
> do it fast
> do it fats without checking i ll check
> edit code fast

**Summary:** Re-implemented all requested features cleanly from the reverted baseline and rebuilt/started the production server:
- **First-Step Permissions:** Hero permission strip + Step 1 Camera & Microphone card first inside `components/OnboardingForm.jsx`, separate `{ audio: true }` fallback in `lib/client/cameraMonitor.js`, and non-blocking warning when webview blocks mic.
- **Disabled Microphone Popup & Violation Alerts:** Added `"mic_disabled"` telemetry, persistent `mic-disabled-popup` with **Retry Microphone** / **Dismiss** and 4s startup warm-up / 3-poll mute debouncing, plus non-blocking `role="status"` toast notifications in `components/AssessmentWorkspace.jsx`.
- **Fullscreen Proctoring:** Added `"fullscreen_exit"` telemetry, fullscreen request on assessment start, header **Enter Fullscreen / Fullscreen Active** button, top banner, violation toast + proof on exit, and auto-exit on submit.
- **Multi-Language Support (`JavaScript`, `Python 3`, `Java`, `C++17`):** Created `lib/services/languages.js` and `lib/services/codeExecutor.js` + `POST /api/sessions/run`, updated `lib/db/index.js`, `lib/db/queries.js`, `lib/services/validation.js`, `lib/services/highlighter.js`, `lib/client/storage.js`, `lib/client/submission.js`, `lib/client/api.js`, `components/CodeEditor.jsx`, `components/HighlightedCode.jsx`, and `components/SessionAuditView.jsx`.
- **Reviewer Filtered Report Downloads & Question Upload:** Wired `filterReviewerSessions`, `buildReportFilterQuery`, `exportFilteredStudentReports`, `GET /api/reviewer/sessions/report` (`format=csv|json`), CSV/PDF question upload (`custom_questions`, `lib/services/questionImport.js`), and the filter + bulk download toolbar in `components/ReviewerRoster.jsx`.
- Verified `npm run build` compiled cleanly (`0` warnings) and started `http://localhost:3000`.
