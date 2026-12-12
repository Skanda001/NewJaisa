import crypto from "node:crypto";
import zlib from "node:zlib";
import { formatTestValue } from "./questions.js";

const VALID_FN_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const VALID_DIFFICULTIES = new Set(["Easy", "Medium", "Hard"]);

export const SAMPLE_QUESTIONS_CSV = [
  "title,difficulty,function_name,prompt,description,starter_code,constraints,test_cases",
  [
    '"Reverse String"',
    '"Easy"',
    '"reverseString"',
    '"Write a JavaScript function reverseString(s) that returns the reversed string."',
    '"Given an input string s, return a new string with its characters in reverse order."',
    '"function reverseString(s) {\n  // Write your solution here\n\n}"',
    '"0 <= s.length <= 10^4"',
    '"[{""args"":[""hello""],""expected"":""olleh"",""isSample"":true},{""args"":[""TestX""],""expected"":""XtseT"",""isSample"":true},{""args"":[""""],""expected"":"""",""isSample"":false}]"',
  ].join(","),
  [
    '"Valid Parentheses"',
    '"Medium"',
    '"isValidParens"',
    '"Write a JavaScript function isValidParens(s) that returns true if brackets ()[]{} are balanced."',
    '"Every opening bracket must be closed in exact reverse order using matching bracket pairs."',
    '"function isValidParens(s) {\n  // Write your solution here\n\n}"',
    '"1 <= s.length <= 10^4; s consists of ()[]{}"',
    '"[""()[]{}""]=>true | [""(]""]=>false | [""{[()]}""]=>true"',
  ].join(","),
].join("\n");

/**
 * Parse RFC-4180 CSV text into an array of string arrays.
 */
export function parseCsvRows(rawText) {
  const text = String(rawText ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let currentRow = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(field);
      field = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(field);
      rows.push(currentRow);
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    rows.push(currentRow);
  }

  return rows.filter((row) => row.some((cell) => cell.trim().length > 0));
}

function normalizeHeader(name) {
  return String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function normalizeDifficulty(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "medium") return "Medium";
  if (s === "hard") return "Hard";
  return VALID_DIFFICULTIES.has(raw) ? raw : "Easy";
}

function inferDefaultArgNames(testCases) {
  const firstArgs = Array.isArray(testCases?.[0]?.args)
    ? testCases[0].args
    : [];
  if (firstArgs.length === 0) return ["input"];
  if (firstArgs.length === 1) {
    return typeof firstArgs[0] === "string"
      ? ["s"]
      : Array.isArray(firstArgs[0])
      ? ["nums"]
      : ["x"];
  }
  return firstArgs.map((val, idx) =>
    typeof val === "string"
      ? idx === 0
        ? "s"
        : idx === 1
        ? "t"
        : `s${idx + 1}`
      : Array.isArray(val)
      ? "nums"
      : idx === 1 && Array.isArray(firstArgs[0])
      ? "target"
      : `arg${idx + 1}`
  );
}

/**
 * Parse flexible test case specs: JSON array OR pipe shorthand `[arg1]=>expected | [arg2]=>expected`.
 */
export function parseTestCasesSpec(raw) {
  if (Array.isArray(raw)) {
    return normalizeTestCaseObjects(raw);
  }
  const text = String(raw ?? "").trim();
  if (!text) {
    return [];
  }

  if (text.startsWith("[")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === "object" && !Array.isArray(parsed[0])) {
        return normalizeTestCaseObjects(parsed);
      }
    } catch {
      // Fall through to pipe-delimited parsing if string starts with args array like ["abc"]=>"a"
    }
  }

  const segments = text
    .split(/\s*\|\s*|\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  const cases = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const sepMatch = seg.match(/^(.*?)(?:\s*(?:=>|->)\s*)(.+)$/);
    if (!sepMatch) {
      continue;
    }
    const leftRaw = sepMatch[1].trim();
    const rightRaw = sepMatch[2].trim();
    try {
      const parsedLeft = JSON.parse(leftRaw.startsWith("[") ? leftRaw : `[${leftRaw}]`);
      const parsedRight = JSON.parse(rightRaw);
      cases.push({
        id: `tc-${i + 1}`,
        label: i < 3 ? `Case ${i + 1}` : `Hidden ${i - 2}`,
        args: Array.isArray(parsedLeft) ? parsedLeft : [parsedLeft],
        expected: parsedRight,
        isSample: i < 3,
      });
    } catch {
      // Skip malformed line cleanly
    }
  }
  return cases;
}

function normalizeTestCaseObjects(items) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || typeof item !== "object") continue;
    const args = Array.isArray(item.args)
      ? item.args
      : item.input !== undefined
      ? Array.isArray(item.input)
        ? item.input
        : [item.input]
      : null;
    if (!args || item.expected === undefined) continue;
    out.push({
      id: typeof item.id === "string" && item.id ? item.id : `tc-${i + 1}`,
      label:
        typeof item.label === "string" && item.label
          ? item.label
          : i < 3
          ? `Case ${i + 1}`
          : `Hidden ${i - 2}`,
      args,
      expected: item.expected,
      isSample:
        typeof item.isSample === "boolean" ? item.isSample : i < 3,
    });
  }
  return out;
}

/**
 * Validate and normalize a parsed question into DB-ready structure.
 */
export function buildNormalizedQuestion(raw, source = "csv", now = Date.now()) {
  const title = String(raw?.title ?? "").trim();
  const functionName = String(
    raw?.functionName ?? raw?.function_name ?? raw?.function ?? ""
  ).trim();
  const prompt = String(raw?.prompt ?? "").trim();
  const description = String(raw?.description ?? "").trim() || prompt;
  const difficulty = normalizeDifficulty(raw?.difficulty);
  const testCases = parseTestCasesSpec(
    raw?.testCases ?? raw?.test_cases ?? raw?.test_cases_json
  );

  if (!title) {
    return { valid: false, error: "Question title is required." };
  }
  if (!VALID_FN_RE.test(functionName)) {
    return {
      valid: false,
      error: `Invalid or missing JS function name for "${title}".`,
    };
  }
  if (!prompt) {
    return { valid: false, error: `Prompt is required for "${title}".` };
  }
  if (testCases.length === 0) {
    return {
      valid: false,
      error: `At least one valid test case is required for "${title}".`,
    };
  }

  let examples = [];
  if (Array.isArray(raw?.examples)) {
    examples = raw.examples;
  } else if (typeof raw?.examples === "string" && raw.examples.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(raw.examples);
      if (Array.isArray(parsed)) examples = parsed;
    } catch {
      examples = [];
    }
  }
  if (examples.length === 0) {
    examples = testCases.slice(0, 3).map((tc) => ({
      input: tc.args.map(formatTestValue).join(", "),
      output: formatTestValue(tc.expected),
      explanation: `${functionName}(${tc.args.map(formatTestValue).join(", ")}) returns ${formatTestValue(tc.expected)}.`,
    }));
  }

  let constraints = [];
  if (Array.isArray(raw?.constraints)) {
    constraints = raw.constraints;
  } else if (typeof raw?.constraints === "string" && raw.constraints.trim()) {
    constraints = raw.constraints
      .split(/\s*;\s*|\r?\n/)
      .map((c) => c.replace(/^[-*]\s*/, "").trim())
      .filter(Boolean);
  }

  let starterCode = String(raw?.starterCode ?? raw?.starter_code ?? "").trim();
  if (!starterCode) {
    const argNames = inferDefaultArgNames(testCases);
    starterCode = `function ${functionName}(${argNames.join(", ")}) {\n  // Write your solution here\n\n}\n`;
  } else if (!starterCode.endsWith("\n")) {
    starterCode += "\n";
  }

  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  const id = `custom-${slug || "problem"}-${crypto.randomUUID().slice(0, 8)}`;

  return {
    valid: true,
    question: {
      id,
      title: title.slice(0, 140),
      difficulty,
      functionName,
      prompt: prompt.slice(0, 1000),
      description: description.slice(0, 4000),
      examples: examples.slice(0, 5),
      constraints: constraints.slice(0, 10),
      starterCode: starterCode.slice(0, 8000),
      testCases: testCases.slice(0, 20),
      source,
      isCustom: true,
      createdAt: now,
    },
  };
}

/**
 * Parse and validate questions from CSV content.
 */
export function parseQuestionsFromCsv(csvText, now = Date.now()) {
  const rows = parseCsvRows(csvText);
  if (rows.length < 2) {
    return {
      ok: false,
      error: "CSV must include a header row and at least one question row.",
      questions: [],
    };
  }

  const headers = rows[0].map(normalizeHeader);
  const questions = [];

  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const obj = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = cells[c] ?? "";
    }
    const built = buildNormalizedQuestion(
      {
        title: obj.title ?? obj.name,
        difficulty: obj.difficulty,
        functionName: obj.function_name ?? obj.functionname ?? obj.function,
        prompt: obj.prompt,
        description: obj.description,
        starterCode: obj.starter_code ?? obj.startercode,
        examples: obj.examples ?? obj.examples_json,
        constraints: obj.constraints ?? obj.constraints_json,
        testCases: obj.test_cases ?? obj.test_cases_json ?? obj.testcases,
      },
      "csv",
      now + r
    );
    if (!built.valid) {
      return {
        ok: false,
        error: `CSV row ${r}: ${built.error}`,
        questions: [],
      };
    }
    questions.push(built.question);
  }

  return { ok: true, error: null, questions };
}

function decodePdfLiteralString(rawBytes) {
  let out = "";
  const bytes = [];
  for (let i = 0; i < rawBytes.length; i++) {
    const c = rawBytes[i];
    if (c === "\\") {
      const nxt = rawBytes[i + 1];
      if (nxt === "n") { bytes.push(10); i += 1; }
      else if (nxt === "r") { bytes.push(13); i += 1; }
      else if (nxt === "t") { bytes.push(9); i += 1; }
      else if (nxt === "b") { bytes.push(8); i += 1; }
      else if (nxt === "f") { bytes.push(12); i += 1; }
      else if (nxt === "(" || nxt === ")" || nxt === "\\") {
        bytes.push(nxt.charCodeAt(0));
        i += 1;
      } else if (/[0-7]/.test(nxt)) {
        const oct = rawBytes.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)[0];
        bytes.push(parseInt(oct, 8));
        i += oct.length;
      } else if (nxt === "\r" && rawBytes[i + 2] === "\n") {
        i += 2;
      } else if (nxt === "\n" || nxt === "\r") {
        i += 1;
      } else if (nxt !== undefined) {
        bytes.push(nxt.charCodeAt(0));
        i += 1;
      }
      continue;
    }
    bytes.push(c.charCodeAt(0) & 0xff);
  }

  // Handle UTF-16BE BOM (\xFE\xFF) if present
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    for (let j = 2; j + 1 < bytes.length; j += 2) {
      out += String.fromCharCode((bytes[j] << 8) | bytes[j + 1]);
    }
    return out;
  }

  return Buffer.from(bytes).toString("latin1");
}

function extractOperatorsFromContentStream(streamText) {
  let result = "";
  let i = 0;

  const readParenLiteral = (start) => {
    let depth = 1;
    let p = start + 1;
    while (p < streamText.length && depth > 0) {
      if (streamText[p] === "\\") {
        p += 2;
        continue;
      }
      if (streamText[p] === "(") depth += 1;
      else if (streamText[p] === ")") depth -= 1;
      p += 1;
    }
    return {
      text: decodePdfLiteralString(streamText.slice(start + 1, Math.max(start + 1, p - 1))),
      nextIdx: p,
    };
  };

  while (i < streamText.length) {
    if (streamText[i] === "(") {
      const lit = readParenLiteral(i);
      const after = streamText.slice(lit.nextIdx, lit.nextIdx + 12);
      if (/^\s*(?:Tj|'|")/.test(after)) {
        result += lit.text;
        if (/^\s*(?:'|")/.test(after)) {
          result += "\n";
        }
      }
      i = lit.nextIdx;
      continue;
    }

    if (streamText[i] === "[") {
      let p = i + 1;
      let combined = "";
      while (p < streamText.length && streamText[p] !== "]") {
        if (streamText[p] === "(") {
          const item = readParenLiteral(p);
          combined += item.text;
          p = item.nextIdx;
        } else if (/[-\d.]/.test(streamText[p])) {
          let numEnd = p + 1;
          while (numEnd < streamText.length && /[\d.]/.test(streamText[numEnd])) numEnd += 1;
          const kern = Number(streamText.slice(p, numEnd));
          if (Number.isFinite(kern) && kern < -180) {
            combined += " ";
          }
          p = numEnd;
        } else {
          p += 1;
        }
      }
      const after = streamText.slice(p + 1, p + 10);
      if (/^\s*TJ/.test(after)) {
        result += combined;
      }
      i = p + 1;
      continue;
    }

    if (
      (streamText.startsWith("Td", i) ||
        streamText.startsWith("TD", i) ||
        streamText.startsWith("T*", i) ||
        streamText.startsWith("ET", i)) &&
      (i === 0 || /\s|\d|\]/.test(streamText[i - 1]))
    ) {
      result += "\n";
    }
    i += 1;
  }

  return result;
}

/**
 * Pure Node.js PDF text extractor (no external packages). Supports uncompressed and /FlateDecode streams.
 */
export function extractTextFromPdfBuffer(inputBuffer) {
  const buf = Buffer.isBuffer(inputBuffer)
    ? inputBuffer
    : Buffer.from(inputBuffer ?? "");
  const latin = buf.toString("latin1");
  if (!latin.startsWith("%PDF-")) {
    return { ok: false, error: "Uploaded file is not a valid PDF document.", text: "" };
  }

  const extractedChunks = [];
  let cursor = 0;

  while (cursor < latin.length) {
    const streamIdx = latin.indexOf("stream", cursor);
    if (streamIdx === -1) break;

    let dataStart = streamIdx + 6;
    if (latin[dataStart] === "\r" && latin[dataStart + 1] === "\n") dataStart += 2;
    else if (latin[dataStart] === "\n" || latin[dataStart] === "\r") dataStart += 1;
    else {
      cursor = dataStart;
      continue;
    }

    const endStreamIdx = latin.indexOf("endstream", dataStart);
    if (endStreamIdx === -1) break;

    const dictSlice = latin.slice(Math.max(0, streamIdx - 320), streamIdx);
    const rawBytes = buf.subarray(dataStart, endStreamIdx);
    let streamStr = null;

    if (/\/FlateDecode\b/.test(dictSlice)) {
      try {
        streamStr = zlib.inflateSync(rawBytes).toString("latin1");
      } catch {
        try {
          streamStr = zlib.inflateRawSync(rawBytes).toString("latin1");
        } catch {
          streamStr = null;
        }
      }
    } else {
      streamStr = rawBytes.toString("latin1");
    }

    if (streamStr && /\bBT\b|Tj|TJ/.test(streamStr)) {
      const piece = extractOperatorsFromContentStream(streamStr).trim();
      if (piece) {
        extractedChunks.push(piece);
      }
    }

    cursor = endStreamIdx + 9;
  }

  if (extractedChunks.length === 0) {
    const rawPiece = extractOperatorsFromContentStream(latin).trim();
    if (rawPiece) {
      extractedChunks.push(rawPiece);
    }
  }

  const fullText = extractedChunks.join("\n").replace(/\r\n/g, "\n").trim();
  if (!fullText) {
    return {
      ok: false,
      error:
        "No selectable text was found in this PDF. Please upload a text-based PDF (not a scanned image) or use CSV.",
      text: "",
    };
  }
  return { ok: true, error: null, text: fullText };
}

/**
 * Parse labeled coding questions from extracted PDF text.
 * Supports multi-question blocks separated by `---` or repeated `Title:` headings.
 */
export function parseQuestionsFromPdfText(text, now = Date.now()) {
  const lines = String(text ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n");

  const blocks = [];
  let current = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^-{3,}$/.test(trimmed) || (/^Title\s*:/i.test(trimmed) && current.some((l) => /^Title\s*:/i.test(l)))) {
      if (current.length > 0) {
        blocks.push(current);
        current = [];
      }
      if (/^Title\s*:/i.test(trimmed)) {
        current.push(line);
      }
      continue;
    }
    if (trimmed.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) {
    blocks.push(current);
  }

  const questions = [];
  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const blockLines = blocks[bIdx];
    const fields = {};
    let activeKey = null;

    for (const rawLine of blockLines) {
      const trimmed = rawLine.trim();
      const match = trimmed.match(
        /^(Title|Difficulty|Function(?:\s*Name)?|Prompt|Description|Constraints|Starter\s*Code|Test\s*Cases|Examples)\s*:\s*(.*)$/i
      );
      if (match) {
        activeKey = normalizeHeader(match[1]);
        if (activeKey === "function_name" || activeKey === "function") activeKey = "function_name";
        if (activeKey === "starter_code") activeKey = "starter_code";
        if (activeKey === "test_cases") activeKey = "test_cases";
        fields[activeKey] = match[2] ? [match[2]] : [];
      } else if (activeKey) {
        fields[activeKey].push(rawLine);
      }
    }

    const joined = {};
    for (const [k, arr] of Object.entries(fields)) {
      joined[k] = arr.join("\n").trim();
    }

    const built = buildNormalizedQuestion(
      {
        title: joined.title,
        difficulty: joined.difficulty,
        functionName: joined.function_name,
        prompt: joined.prompt,
        description: joined.description,
        constraints: joined.constraints,
        starterCode: joined.starter_code,
        examples: joined.examples,
        testCases: joined.test_cases,
      },
      "pdf",
      now + bIdx
    );

    if (!built.valid) {
      return {
        ok: false,
        error: `PDF section ${bIdx + 1}: ${built.error} Expected labels: Title:, Difficulty:, Function:, Prompt:, Test Cases:.`,
        questions: [],
      };
    }
    questions.push(built.question);
  }

  if (questions.length === 0) {
    return {
      ok: false,
      error: "No valid question blocks found in PDF.",
      questions: [],
    };
  }

  return { ok: true, error: null, questions };
}
