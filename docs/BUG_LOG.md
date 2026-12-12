# Bug & Edge-Case Log

Entries record real bugs encountered or edge cases explicitly designed and tested, with symptom, root cause, fix, and covering test.

---

## Entry 1 — Bug found: Caret placement race after pressing `Tab` in `CodeEditor`

- **Label:** Bug found
- **Symptom:** During Playwright E2E testing (`UC-01 / happy path`), pressing `Tab` and immediately typing `"return null;\n}"` produced `"  eturn null;\n}r"` instead of `"  return null;\n}"`.
- **Root cause:** `CodeEditor.jsx` restored `selectionStart` and `selectionEnd` inside `requestAnimationFrame` (~16 ms async callback). When React re-rendered the controlled `<textarea>` value synchronously after `Tab`, the browser temporarily moved the caret to the end of the text, so the first fast keystroke (`'r'`) landed at the end before `requestAnimationFrame` reset the caret position.
- **Fix:** Stored the target caret offset in `pendingSelectionRef` and applied `textarea.setSelectionRange(pos, pos)` synchronously inside `useLayoutEffect` right after React commits the updated `value`.
- **Covering test:** `tests/e2e/assessment.spec.js` — `UC-01, UC-02, UC-03, UC-06: Happy path (start -> focus switch -> paste -> submit -> reviewer verifies)` (`press("Tab")` followed immediately by `type("return null;\n}")`).
