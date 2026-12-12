import { deepEqual, formatTestValue } from "@/lib/services/questions.js";

const DEFAULT_TIMEOUT_MS = 1500;

const SANDBOX_SRC_DOC = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body>
<script>
(function () {
  function isSame(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== typeof b || a === null || b === null) return false;
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
      for (var i = 0; i < a.length; i++) {
        if (!isSame(a[i], b[i])) return false;
      }
      return true;
    }
    if (typeof a === "object") {
      var ka = Object.keys(a), kb = Object.keys(b);
      if (ka.length !== kb.length) return false;
      for (var j = 0; j < ka.length; j++) {
        var k = ka[j];
        if (!Object.prototype.hasOwnProperty.call(b, k) || !isSame(a[k], b[k])) return false;
      }
      return true;
    }
    return false;
  }

  function safeClone(val) {
    try { return JSON.parse(JSON.stringify(val)); } catch { return val; }
  }

  function safeFormat(val) {
    if (val === undefined) return "undefined";
    try { return JSON.stringify(val); } catch { return String(val); }
  }

  window.addEventListener("message", function (ev) {
    var msg = ev && ev.data;
    if (!msg || msg.type !== "run") return;

    var runId = msg.runId;
    var logs = [];
    var captureLog = function () {
      if (logs.length >= 20) return;
      var parts = [];
      for (var i = 0; i < arguments.length; i++) {
        var arg = arguments[i];
        parts.push(typeof arg === "string" ? arg : safeFormat(arg));
      }
      logs.push(parts.join(" "));
    };

    var sandboxConsole = {
      log: captureLog,
      warn: captureLog,
      error: captureLog,
      info: captureLog,
    };

    var t0 = performance.now();
    var targetFn = null;

    try {
      var compiled = new Function(
        "console",
        "fetch",
        "XMLHttpRequest",
        "WebSocket",
        "EventSource",
        '"use strict";\\n' + msg.code + '\\n;return (typeof ' + msg.functionName + ' === "function" ? ' + msg.functionName + ' : null);'
      );
      targetFn = compiled(sandboxConsole, undefined, undefined, undefined, undefined);
    } catch (syntaxErr) {
      window.parent.postMessage({
        type: "result",
        runId: runId,
        ok: false,
        verdict: "Syntax / Compile Error",
        error: syntaxErr && syntaxErr.message ? syntaxErr.message : String(syntaxErr),
        runtimeMs: Math.max(0, Math.round(performance.now() - t0)),
        logs: logs,
        results: [],
      }, "*");
      return;
    }

    if (typeof targetFn !== "function") {
      window.parent.postMessage({
        type: "result",
        runId: runId,
        ok: false,
        verdict: "Missing Function",
        error: 'Function "' + msg.functionName + '" was not found in your code.',
        runtimeMs: Math.max(0, Math.round(performance.now() - t0)),
        logs: logs,
        results: [],
      }, "*");
      return;
    }

    var results = [];
    var cases = Array.isArray(msg.testCases) ? msg.testCases : [];
    for (var idx = 0; idx < cases.length; idx++) {
      var tc = cases[idx];
      var caseStart = performance.now();
      var clonedArgs = safeClone(tc.args);
      try {
        var actual = targetFn.apply(null, clonedArgs);
        var passed = isSame(actual, tc.expected);
        results.push({
          id: tc.id,
          label: tc.label,
          isSample: Boolean(tc.isSample),
          passed: passed,
          inputText: Array.isArray(tc.args) ? tc.args.map(safeFormat).join(", ") : "",
          expectedText: safeFormat(tc.expected),
          actualText: safeFormat(actual),
          durationMs: Math.max(0, Math.round(performance.now() - caseStart)),
          error: null,
        });
      } catch (rtErr) {
        results.push({
          id: tc.id,
          label: tc.label,
          isSample: Boolean(tc.isSample),
          passed: false,
          inputText: Array.isArray(tc.args) ? tc.args.map(safeFormat).join(", ") : "",
          expectedText: safeFormat(tc.expected),
          actualText: "Runtime Error",
          durationMs: Math.max(0, Math.round(performance.now() - caseStart)),
          error: rtErr && rtErr.message ? rtErr.message : String(rtErr),
        });
      }
    }

    window.parent.postMessage({
      type: "result",
      runId: runId,
      ok: true,
      error: null,
      runtimeMs: Math.max(0, Math.round(performance.now() - t0)),
      logs: logs,
      results: results,
    }, "*");
  });
})();
</script>
</body>
</html>`;

/**
 * Summarize an array of per-case test outcomes cleanly.
 */
export function buildTestRunSummary(results = [], questionId = "", runtimeMs = 0) {
  const totalCount = results.length;
  const passedCount = results.filter((r) => r.passed).length;
  const hasRuntimeErr = results.some((r) => Boolean(r.error));
  let verdict = "Wrong Answer";
  if (totalCount > 0 && passedCount === totalCount) {
    verdict = "Accepted";
  } else if (hasRuntimeErr) {
    verdict = "Runtime Error";
  }

  return {
    questionId,
    passedCount,
    totalCount,
    verdict,
    runtimeMs: Math.max(0, Math.round(runtimeMs)),
  };
}

/**
 * Pure test-case evaluation helper (injectable in unit tests or headless evaluation).
 */
export function evaluateCasesPure({ code, question, evaluateFn }) {
  const cases = Array.isArray(question?.testCases) ? question.testCases : [];
  if (typeof evaluateFn !== "function") {
    throw new Error("evaluateFn is required");
  }
  const t0 = Date.now();
  let fn;
  try {
    fn = evaluateFn(code, question.functionName);
  } catch (err) {
    return {
      ok: false,
      verdict: "Compile Error",
      error: err?.message || "Invalid JavaScript syntax",
      passedCount: 0,
      totalCount: cases.length,
      runtimeMs: 0,
      logs: [],
      results: [],
    };
  }

  if (typeof fn !== "function") {
    return {
      ok: false,
      verdict: "Missing Function",
      error: `Function "${question.functionName}" was not found in your code.`,
      passedCount: 0,
      totalCount: cases.length,
      runtimeMs: 0,
      logs: [],
      results: [],
    };
  }

  const results = cases.map((tc) => {
    const clonedArgs = JSON.parse(JSON.stringify(tc.args));
    try {
      const actual = fn(...clonedArgs);
      return {
        id: tc.id,
        label: tc.label,
        isSample: Boolean(tc.isSample),
        passed: deepEqual(actual, tc.expected),
        inputText: tc.args.map(formatTestValue).join(", "),
        expectedText: formatTestValue(tc.expected),
        actualText: formatTestValue(actual),
        durationMs: 0,
        error: null,
      };
    } catch (err) {
      return {
        id: tc.id,
        label: tc.label,
        isSample: Boolean(tc.isSample),
        passed: false,
        inputText: tc.args.map(formatTestValue).join(", "),
        expectedText: formatTestValue(tc.expected),
        actualText: "Runtime Error",
        durationMs: 0,
        error: err?.message || String(err),
      };
    }
  });

  const summary = buildTestRunSummary(
    results,
    question.id,
    Math.max(0, Date.now() - t0)
  );
  return {
    ok: true,
    ...summary,
    error: null,
    logs: [],
    results,
  };
}

/**
 * Execute candidate code against test cases inside a zero-privilege
 * opaque-origin <iframe sandbox="allow-scripts"> with a hard timeout kill switch.
 */
export function runQuestionTestCases({
  code,
  question,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  win = typeof window !== "undefined" ? window : null,
  doc = typeof document !== "undefined" ? document : null,
} = {}) {
  const cases = Array.isArray(question?.testCases) ? question.testCases : [];
  if (!question?.functionName || cases.length === 0) {
    return Promise.resolve({
      ok: false,
      verdict: "No Test Cases",
      error: "No test cases are configured for this problem.",
      passedCount: 0,
      totalCount: 0,
      runtimeMs: 0,
      logs: [],
      results: [],
    });
  }

  if (!win || !doc || typeof doc.createElement !== "function" || !doc.body) {
    return Promise.resolve({
      ok: false,
      verdict: "Sandbox Unavailable",
      error: "Browser sandbox execution environment is unavailable.",
      passedCount: 0,
      totalCount: cases.length,
      runtimeMs: 0,
      logs: [],
      results: [],
    });
  }

  return new Promise((resolve) => {
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const iframe = doc.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.style.display = "none";
    iframe.srcdoc = SANDBOX_SRC_DOC;

    let settled = false;
    let timerId = null;

    function cleanup() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      win.removeEventListener("message", onMessage);
      try {
        iframe.remove();
      } catch {
        // Ignore already detached iframe
      }
    }

    function finish(payload) {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(payload);
    }

    function onMessage(ev) {
      if (
        ev.source !== iframe.contentWindow ||
        !ev.data ||
        ev.data.runId !== runId ||
        ev.data.type !== "result"
      ) {
        return;
      }
      const data = ev.data;
      if (!data.ok) {
        finish({
          ok: false,
          verdict: data.verdict || "Error",
          error: data.error || "Execution failed.",
          passedCount: 0,
          totalCount: cases.length,
          runtimeMs: data.runtimeMs ?? 0,
          logs: Array.isArray(data.logs) ? data.logs : [],
          results: [],
        });
        return;
      }

      const results = Array.isArray(data.results) ? data.results : [];
      const summary = buildTestRunSummary(
        results,
        question.id,
        data.runtimeMs ?? 0
      );
      finish({
        ok: true,
        ...summary,
        error: null,
        logs: Array.isArray(data.logs) ? data.logs : [],
        results,
      });
    }

    win.addEventListener("message", onMessage);

    timerId = setTimeout(() => {
      finish({
        ok: false,
        timedOut: true,
        verdict: "Time Limit Exceeded",
        error: `Execution timed out after ${timeoutMs}ms. Check for infinite loops.`,
        passedCount: 0,
        totalCount: cases.length,
        runtimeMs: timeoutMs,
        logs: [],
        results: [],
      });
    }, timeoutMs);

    iframe.addEventListener("load", () => {
      try {
        iframe.contentWindow?.postMessage(
          {
            type: "run",
            runId,
            code,
            functionName: question.functionName,
            testCases: cases,
          },
          "*"
        );
      } catch (err) {
        finish({
          ok: false,
          verdict: "Sandbox Error",
          error: err?.message || "Failed to send code to sandbox.",
          passedCount: 0,
          totalCount: cases.length,
          runtimeMs: 0,
          logs: [],
          results: [],
        });
      }
    });

    doc.body.appendChild(iframe);
  });
}
