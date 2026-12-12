import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildTestRunSummary } from "../client/codeRunner.js";
import { getQuestionSignature, normalizeLanguage } from "./languages.js";
import { deepEqual, formatTestValue } from "./questions.js";

const execFileAsync = promisify(execFile);
const RUN_TIMEOUT_MS = 6000;
const RESULT_MARKER = "___TESTX_JSON___";

async function runProcess(cmd, args, cwd, timeoutMs = RUN_TIMEOUT_MS) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    return { ok: true, stdout: stdout ?? "", stderr: stderr ?? "" };
  } catch (err) {
    return {
      ok: false,
      timedOut: Boolean(err?.killed) || err?.signal === "SIGTERM",
      code: err?.code ?? null,
      stdout: err?.stdout ?? "",
      stderr: err?.stderr ?? "",
      message: err?.message || "Execution failed.",
    };
  }
}

function buildFinalPayload(results, questionId, runtimeMs, stdoutText) {
  const summary = buildTestRunSummary(results, questionId, runtimeMs);
  const logs = String(stdoutText ?? "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l && !l.startsWith(RESULT_MARKER))
    .slice(0, 20);

  return {
    ok: true,
    ...summary,
    error: null,
    logs,
    results,
  };
}

function buildErrorPayload(verdict, error, totalCount, runtimeMs = 0, logs = []) {
  return {
    ok: false,
    verdict,
    error,
    passedCount: 0,
    totalCount,
    runtimeMs,
    logs,
    results: [],
  };
}

async function runPythonTests({ code, question, workDir }) {
  const cases = question.testCases;
  const scriptPath = path.join(workDir, "runner.py");
  const harness = `
import json, sys, traceback
from typing import *

${code}

_cases = json.loads(${JSON.stringify(JSON.stringify(cases))})
_fn_name = ${JSON.stringify(question.functionName)}
_fn = globals().get(_fn_name)
if not callable(_fn):
    print(${JSON.stringify(RESULT_MARKER)} + json.dumps({"fatal": "Missing Function", "error": f"Function '{_fn_name}' is not defined."}))
    sys.exit(0)

_out = []
for _tc in _cases:
    try:
        _res = _fn(*_tc["args"])
        _out.append({"actual": _res, "hasActual": True, "error": None})
    except Exception as _exc:
        _out.append({"actual": None, "hasActual": False, "error": str(_exc) or type(_exc).__name__})

print(${JSON.stringify(RESULT_MARKER)} + json.dumps({"results": _out}))
`;
  fs.writeFileSync(scriptPath, harness, "utf8");

  const t0 = Date.now();
  let proc = await runProcess("python", [scriptPath], workDir);
  if (!proc.ok && proc.code === "ENOENT") {
    proc = await runProcess("python3", [scriptPath], workDir);
  }
  const runtimeMs = Math.max(0, Date.now() - t0);

  if (!proc.ok) {
    if (proc.timedOut) {
      return buildErrorPayload(
        "Time Limit Exceeded",
        `Python execution timed out after ${RUN_TIMEOUT_MS}ms.`,
        cases.length,
        runtimeMs
      );
    }
    return buildErrorPayload(
      "Syntax / Compile Error",
      (proc.stderr || proc.message).slice(0, 600),
      cases.length,
      runtimeMs
    );
  }

  return parseMarkerOutput(proc.stdout, cases, question.id, runtimeMs);
}

function javaLiteral(val, type) {
  if (val === null || val === undefined) return "null";
  switch (type) {
    case "int":
      return String(Math.trunc(val));
    case "double":
      return String(Number(val));
    case "boolean":
      return val ? "true" : "false";
    case "string":
    case "nullable_string":
      return JSON.stringify(String(val));
    case "int[]":
      return `new int[]{${val.map((x) => Math.trunc(x)).join(", ")}}`;
    case "double[]":
      return `new double[]{${val.map((x) => Number(x)).join(", ")}}`;
    case "string[]":
      return `new String[]{${val.map((x) => JSON.stringify(String(x))).join(", ")}}`;
    default:
      return JSON.stringify(String(val));
  }
}

async function runJavaTests({ code, question, workDir }) {
  const cases = question.testCases;
  const sig = getQuestionSignature(question);
  const fnName = question.functionName;
  const mainPath = path.join(workDir, "Main.java");

  const caseCalls = cases
    .map((tc, idx) => {
      const argExprs = sig.params.map((p, pIdx) => javaLiteral(tc.args[pIdx], p.type));
      return `
        try {
            Object _r${idx} = sol.${fnName}(${argExprs.join(", ")});
            jsonOut.append("{\\"hasActual\\":true,\\"actual\\":").append(toJson(_r${idx})).append(",\\"error\\":null}");
        } catch (Throwable _e${idx}) {
            jsonOut.append("{\\"hasActual\\":false,\\"actual\\":null,\\"error\\":").append(quote(String.valueOf(_e${idx}))).append("}");
        }
        ${idx < cases.length - 1 ? 'jsonOut.append(",");' : ""}`;
    })
    .join("\n");

  const strippedCode = code.replace(/\bpublic\s+class\s+Solution\b/g, "class Solution");
  const javaSource = `import java.util.*;

${strippedCode}

public class Main {
    static String quote(String s) {
        if (s == null) return "null";
        StringBuilder sb = new StringBuilder("\\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\\\') sb.append("\\\\\\\\");
            else if (c == '\\"') sb.append("\\\\\\"");
            else if (c == '\\n') sb.append("\\\\n");
            else if (c == '\\r') sb.append("\\\\r");
            else if (c == '\\t') sb.append("\\\\t");
            else sb.append(c);
        }
        sb.append("\\"");
        return sb.toString();
    }

    static String toJson(Object val) {
        if (val == null) return "null";
        if (val instanceof Boolean || val instanceof Number) return val.toString();
        if (val instanceof Character) return quote(String.valueOf(val));
        if (val instanceof String) return quote((String) val);
        if (val instanceof int[]) {
            int[] arr = (int[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(arr[i]);
            }
            return sb.append("]").toString();
        }
        if (val instanceof double[]) {
            double[] arr = (double[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(arr[i]);
            }
            return sb.append("]").toString();
        }
        if (val instanceof String[]) {
            String[] arr = (String[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(quote(arr[i]));
            }
            return sb.append("]").toString();
        }
        return quote(String.valueOf(val));
    }

    public static void main(String[] args) {
        Solution sol = new Solution();
        StringBuilder jsonOut = new StringBuilder("{\\"results\\":[");
        ${caseCalls}
        jsonOut.append("]}");
        System.out.println("${RESULT_MARKER}" + jsonOut.toString());
    }
}
`;

  fs.writeFileSync(mainPath, javaSource, "utf8");
  const t0 = Date.now();
  const compiled = await runProcess("javac", [mainPath], workDir, 10_000);
  if (!compiled.ok) {
    return buildErrorPayload(
      "Compile Error",
      (compiled.stderr || compiled.message).slice(0, 800),
      cases.length,
      Math.max(0, Date.now() - t0)
    );
  }

  const runRes = await runProcess("java", ["-cp", workDir, "Main"], workDir);
  const runtimeMs = Math.max(0, Date.now() - t0);
  if (!runRes.ok) {
    return buildErrorPayload(
      runRes.timedOut ? "Time Limit Exceeded" : "Runtime Error",
      (runRes.stderr || runRes.message).slice(0, 600),
      cases.length,
      runtimeMs
    );
  }

  return parseMarkerOutput(runRes.stdout, cases, question.id, runtimeMs);
}

function cppLiteral(val, type) {
  if (val === null || val === undefined) return '""';
  switch (type) {
    case "int":
      return String(Math.trunc(val));
    case "double":
      return String(Number(val));
    case "boolean":
      return val ? "true" : "false";
    case "string":
    case "nullable_string":
      return `string(${JSON.stringify(String(val))})`;
    case "int[]":
      return `vector<int>{${val.map((x) => Math.trunc(x)).join(", ")}}`;
    case "double[]":
      return `vector<double>{${val.map((x) => Number(x)).join(", ")}}`;
    case "string[]":
      return `vector<string>{${val.map((x) => `string(${JSON.stringify(String(x))})`).join(", ")}}`;
    default:
      return `string(${JSON.stringify(String(val))})`;
  }
}

async function runCppTests({ code, question, workDir }) {
  const cases = question.testCases;
  const sig = getQuestionSignature(question);
  const fnName = question.functionName;
  const cppPath = path.join(workDir, "main.cpp");
  const exePath = path.join(workDir, process.platform === "win32" ? "main.exe" : "main.out");

  const hasHeader = /#\s*include/.test(code);
  const nullableEmptyAsNull = sig.returnType === "nullable_string" ? "true" : "false";
  const caseCalls = cases
    .map((tc, idx) => {
      const argExprs = sig.params.map((p, pIdx) => cppLiteral(tc.args[pIdx], p.type));
      return `
    {
        auto _r = sol.${fnName}(${argExprs.join(", ")});
        out << "{\\"hasActual\\":true,\\"actual\\":" << toJson(_r, ${nullableEmptyAsNull}) << ",\\"error\\":null}";
        ${idx < cases.length - 1 ? 'out << ",";' : ""}
    }`;
    })
    .join("\n");

  const cppSource = `${hasHeader ? "" : "#include <bits/stdc++.h>\nusing namespace std;\n"}
${code}

static string jsonQuote(const string& s) {
    string r = "\\"";
    for (char c : s) {
        if (c == '\\\\') r += "\\\\\\\\";
        else if (c == '\\"') r += "\\\\\\"";
        else if (c == '\\n') r += "\\\\n";
        else if (c == '\\r') r += "\\\\r";
        else if (c == '\\t') r += "\\\\t";
        else r += c;
    }
    r += "\\"";
    return r;
}

static string toJson(int v, bool) { return to_string(v); }
static string toJson(double v, bool) { ostringstream os; os << v; return os.str(); }
static string toJson(bool v, bool) { return v ? "true" : "false"; }
static string toJson(const string& v, bool emptyIsNull) {
    if (emptyIsNull && v.empty()) return "null";
    return jsonQuote(v);
}
static string toJson(const vector<int>& arr, bool) {
    string s = "[";
    for (size_t i = 0; i < arr.size(); i++) {
        if (i > 0) s += ",";
        s += to_string(arr[i]);
    }
    return s + "]";
}
static string toJson(const vector<double>& arr, bool) {
    ostringstream os;
    os << "[";
    for (size_t i = 0; i < arr.size(); i++) {
        if (i > 0) os << ",";
        os << arr[i];
    }
    os << "]";
    return os.str();
}
static string toJson(const vector<string>& arr, bool) {
    string s = "[";
    for (size_t i = 0; i < arr.size(); i++) {
        if (i > 0) s += ",";
        s += jsonQuote(arr[i]);
    }
    return s + "]";
}

int main() {
    Solution sol;
    ostringstream out;
    out << "{\\"results\\":[";
    ${caseCalls}
    out << "]}";
    cout << "${RESULT_MARKER}" << out.str() << endl;
    return 0;
}
`;

  fs.writeFileSync(cppPath, cppSource, "utf8");
  const t0 = Date.now();
  const compiled = await runProcess("g++", ["-std=c++17", cppPath, "-o", exePath], workDir, 12_000);
  if (!compiled.ok) {
    return buildErrorPayload(
      "Compile Error",
      (compiled.stderr || compiled.message).slice(0, 800),
      cases.length,
      Math.max(0, Date.now() - t0)
    );
  }

  const runRes = await runProcess(exePath, [], workDir);
  const runtimeMs = Math.max(0, Date.now() - t0);
  if (!runRes.ok) {
    return buildErrorPayload(
      runRes.timedOut ? "Time Limit Exceeded" : "Runtime Error",
      (runRes.stderr || runRes.message).slice(0, 600),
      cases.length,
      runtimeMs
    );
  }

  return parseMarkerOutput(runRes.stdout, cases, question.id, runtimeMs);
}

function parseMarkerOutput(stdout, cases, questionId, runtimeMs) {
  const lines = String(stdout ?? "").split(/\r?\n/);
  const markerLine = lines.find((line) => line.startsWith(RESULT_MARKER));
  if (!markerLine) {
    return buildErrorPayload(
      "Runtime Error",
      "Program exited without returning structured test results.",
      cases.length,
      runtimeMs
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(markerLine.slice(RESULT_MARKER.length));
  } catch {
    return buildErrorPayload(
      "Runtime Error",
      "Failed to parse runner output.",
      cases.length,
      runtimeMs
    );
  }

  if (parsed?.fatal) {
    return buildErrorPayload(
      parsed.fatal,
      parsed.error || "Execution failed.",
      cases.length,
      runtimeMs
    );
  }

  const rawResults = Array.isArray(parsed?.results) ? parsed.results : [];
  const results = cases.map((tc, idx) => {
    const r = rawResults[idx] ?? {};
    if (r.error) {
      return {
        id: tc.id,
        label: tc.label,
        isSample: tc.isSample,
        passed: false,
        inputText: tc.args.map(formatTestValue).join(", "),
        expectedText: formatTestValue(tc.expected),
        actualText: "Error",
        error: r.error,
      };
    }
    const passed = r.hasActual ? deepEqual(r.actual, tc.expected) : false;
    return {
      id: tc.id,
      label: tc.label,
      isSample: tc.isSample,
      passed,
      inputText: tc.args.map(formatTestValue).join(", "),
      expectedText: formatTestValue(tc.expected),
      actualText: r.hasActual ? formatTestValue(r.actual) : "undefined",
      error: null,
    };
  });

  return buildFinalPayload(results, questionId, runtimeMs, stdout);
}

/**
 * Execute server-side coding tests for Python, Java, or C++ in an isolated temporary directory.
 */
export async function executeLanguageTests({ code, language, question }) {
  const lang = normalizeLanguage(language);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "testx-run-"));

  try {
    if (lang === "python") {
      return await runPythonTests({ code, question, workDir });
    }
    if (lang === "java") {
      return await runJavaTests({ code, question, workDir });
    }
    if (lang === "cpp") {
      return await runCppTests({ code, question, workDir });
    }
    return buildErrorPayload(
      "Unsupported Language",
      `Unsupported server runner language: ${language}`,
      question?.testCases?.length ?? 0
    );
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}
