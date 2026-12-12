# Bug & Edge-Case Log

Entries record real bugs encountered or edge cases explicitly designed and tested, with symptom, root cause, fix, and covering test.

---

## Entry 1 — Bug found: Caret placement race after pressing `Tab` in `CodeEditor`

- **Label:** Bug found
- **Symptom:** During Playwright E2E testing (`UC-01 / happy path`), pressing `Tab` and immediately typing `"return null;\n}"` produced `"  eturn null;\n}r"` instead of `"  return null;\n}"`.
- **Root cause:** `CodeEditor.jsx` restored `selectionStart` and `selectionEnd` inside `requestAnimationFrame` (~16 ms async callback). When React re-rendered the controlled `<textarea>` value synchronously after `Tab`, the browser temporarily moved the caret to the end of the text, so the first fast keystroke (`'r'`) landed at the end before `requestAnimationFrame` reset the caret position.
- **Fix:** Stored the target caret offset in `pendingSelectionRef` and applied `textarea.setSelectionRange(pos, pos)` synchronously inside `useLayoutEffect` right after React commits the updated `value`.
- **Covering test:** `tests/e2e/assessment.spec.js` — `UC-01, UC-02, UC-03, UC-06: Happy path (start -> focus switch -> paste -> submit -> reviewer verifies)` (`press("Tab")` followed immediately by `type("return null;\n}")`).

---

## Entry 2 — Bug found: React 19 ESLint purity and effect-state violations in `OnboardingForm` and `ReviewerPage`

- **Label:** Bug found
- **Symptom:** `npm run lint` failed with `react-hooks/set-state-in-effect` (`OnboardingForm.jsx` calling `setCheckingRedirect(false)` synchronously inside `useEffect`) and `react-hooks/purity` (`app/reviewer/page.js` calling `Date.now()` inside component render).
- **Root cause:** `eslint-config-next@16.5.1` enables React 19 strict hook and component purity checks that disallow synchronous `setState` in effects and impure functions like `Date.now()` directly in JSX render bodies.
- **Fix:** Refactored `OnboardingForm.jsx` to read `localStorage` hydration/redirect status via `useSyncExternalStore` (with `useEffect` only performing the `router.replace` side effect), and updated `app/reviewer/page.js` to invoke `listReviewerSessions()` using its default timestamp inside the service layer.
- **Covering test:** `npm run lint` (0 errors) plus `tests/e2e/assessment.spec.js` (`UC-01` onboarding and `UC-06` `/reviewer` roster).

---

## Entry 3 — Bug found: Turbopack whole-project filesystem tracing warning on dynamic `DATABASE_PATH`

- **Label:** Bug found
- **Symptom:** `npm run build` emitted a warning in `lib/db/index.js` (`Dynamic filesystem access causes tracing of the whole project` on `path.resolve(process.cwd(), raw)`).
- **Root cause:** Turbopack's static output file tracer observed `path.resolve(process.cwd(), raw)` where `raw` comes from `process.env.DATABASE_PATH` at runtime, causing it to treat the workspace root as a potential traced asset directory.
- **Fix:** Annotated the call with `path.resolve(/*turbopackIgnore: true*/ process.cwd(), raw)` in `lib/db/index.js`.
- **Covering test:** `npm run build` completes with zero warnings, and `tests/unit/db.test.js` + `tests/integration/api-routes.test.js` verify dynamic `DATABASE_PATH` resolution across isolated temporary SQLite files.

---

## Entry 4 — Edge case designed for: Distinguishing page reload from navigating away under `pagehide` and Web Locks double-mount

- **Label:** Edge case designed for
- **Symptom / Risk:** A browser page refresh fires `pagehide` and `visibilitychange` (`hidden`), which naively looks like a tab switch (`integrity_blur`); additionally, React StrictMode in `npm run dev` mounts, cleans up, and re-mounts effects synchronously, which blocks the single tab if Web Locks uses `ifAvailable: true`.
- **Root cause:** Standard `visibilitychange`/`blur` listeners cannot distinguish a reload from switching away without persisting `isAway` and leaving timestamp across unload, and non-queued Web Locks fail before StrictMode's first cleanup resolves.
- **Fix:** Built `createFocusTracker` (`lib/client/focusTracker.js`) to persist `{ isAway, leavingTime }` in `localStorage` on `pagehide`, ignore trailing `visibilitychange` events, and inspect `performance.getEntriesByType("navigation")[0].type` on next load (`reload` while focused records nothing; `navigate` records `blur` at leaving time + `focus` now; reload while already away records `focus` only). Built `acquireWorkspaceLock` (`lib/client/lock.js`) using queued Web Locks mode with immediate abort/release in effect cleanup.
- **Covering test:** `tests/unit/telemetry.test.js` (`UC-02` reload vs navigate vs already-away), `tests/unit/client-core.test.js` (StrictMode double-mount and second-tab block), and `tests/e2e/assessment.spec.js` (`UC-02: Refresh mid-test preserves draft and clock without spurious blur`).

---

## Entry 5 — Edge case designed for: Corrupt, gapped, or unclosed telemetry rendering in Reviewer Audit

- **Label:** Edge case designed for
- **Symptom / Risk:** If stored `events` rows contain invalid JSON, unknown event types, missing `client_ts`, skipped `seq` numbers, an unclosed `integrity_blur` without a returning `integrity_focus`, or an unparseable snapshot data URL, the `/reviewer/sessions/[id]` audit view could crash or misreport integrity timelines.
- **Root cause:** Trusting persisted telemetry strings unconditionally in server rendering causes unhandled exceptions in `JSON.parse` or timestamp math.
- **Fix:** Implemented `analyzeSessionTelemetry` (`lib/services/assessment.js`) with defensive `try/catch` JSON parsing, strict schema checks, `seq`-gap detection, open-blur tracking, and explicit fallback descriptors (`Unreadable event`, `Missing events`, `No return recorded`), paired with `SnapshotThumbnail.jsx`'s `onError` placeholder (`Snapshot unavailable`) and empty-log `"No telemetry recorded"` UI.
- **Covering test:** `tests/unit/assessment.test.js` (`UC-06: produces safe fallback timeline entries...`) and `tests/integration/api-routes.test.js` (`UC-06: enforces reviewer auth, handles corrupt stored telemetry...`).

---

## Entry 6 — Bug found: Fresh-clone `npm install` triggered `node-gyp rebuild` on `better-sqlite3@13.2.0`

- **Label:** Bug found
- **Symptom:** Running a fresh `npm install` in an isolated temporary clone failed with `node-gyp rebuild` (`Could not find any Visual Studio installation to use`), even though `better-sqlite3@13.2.0` bundles prebuilt N-API binaries for Windows, macOS, and Linux and declares `"gypfile": false` in its own `package.json`.
- **Root cause:** `package-lock.json` does not retain `"gypfile": false`, so npm `11.19.0` detected `binding.gyp` inside `node_modules/better-sqlite3` during lockfile restoration and synthesized a `node-gyp rebuild` lifecycle script.
- **Fix:** Added `.npmrc` with `ignore-scripts=true` so fresh `npm install` runs use `better-sqlite3`'s bundled prebuilt `.node` binaries directly across Windows, macOS, and Linux without requiring a C++ compiler toolchain.
- **Covering test:** Clean temporary-folder clone audit executing `npm install` → `npx playwright install chromium` → `npm run lint` → `npm run test` → `npm run build` → `npm run test:e2e` (all exited `0`).

---

## Entry 7 — Bug found: Hidden `<video>` off-viewport throttling and missing camera-based phone glare/object scan

- **Label:** Bug found
- **Symptom:** During live manual testing in Chrome on `http://localhost:3000`, holding a smartphone in front of the laptop camera logged zero `external_device` events and zero proof photos in `data/demo-logs/*.jsonl` and `/reviewer`.
- **Root cause:** Three factors combined: (1) `.hiddenCameraFeed` used `left: -9999px`, which places the element outside the browser viewport where Chromium throttles/suspends video frame decoding; (2) the watchdog only checked for pitch-black lens blockage (`avgLuma < 8 && stdDev < 3`) every 5s (requiring 10s of pitch darkness) and had no check for bright handheld phone screens or object occlusion; (3) `/reviewer` only rendered proof images after expanding **Quick Report** or clicking **View Audit**.
- **Fix:** Moved `.hiddenCameraFeed` inside the viewport (`right: 0; bottom: 0; width: 2px; height: 2px; opacity: 0.001; z-index: -1`), added 1s `8x6` grid luminance/baseline anomaly detection (`computeFrameGrid`, `evaluateCameraGridAnomaly`, `inspectCameraFrame` in `lib/client/cameraMonitor.js`) catching `phone_screen_glare` and `camera_device_object` with proof capture, and added immediate inline proof thumbnail strips directly on flagged `/reviewer` rows.
- **Covering test:** `tests/unit/telemetry.test.js` (`computeFrameGrid` / `evaluateCameraGridAnomaly`) and `tests/e2e/assessment.spec.js` (`UC-02, UC-06: Camera bright-screen phone detection triggers silent flag and proof photo for reviewer`).
