import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  SAMPLE_QUESTIONS_CSV,
  extractTextFromPdfBuffer,
  parseQuestionsFromCsv,
  parseQuestionsFromPdfText,
} from "@/lib/services/questionImport.js";
import {
  QUESTION_BANK,
  getAllQuestions,
  getQuestionById,
  pickRandomQuestion,
} from "@/lib/services/questions.js";
import {
  evaluateCasesPure,
} from "@/lib/client/codeRunner.js";

function compileRef(code, fnName) {
  return new Function(`${code}\nreturn typeof ${fnName} === "function" ? ${fnName} : null;`)();
}

/**
 * Build a minimal valid PDF buffer (with uncompressed or FlateDecode content stream) for testing.
 */
function buildSyntheticPdfBuffer(lines, compress = true) {
  const escaped = lines
    .map((line) => `(${line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)")}) Tj T*`)
    .join("\n");
  const contentStream = `BT\n/F1 12 Tf\n0 -16 Td\n${escaped}\nET\n`;
  const streamBytes = compress
    ? zlib.deflateSync(Buffer.from(contentStream, "latin1"))
    : Buffer.from(contentStream, "latin1");
  const filterPart = compress ? "/Filter /FlateDecode " : "";

  const header = Buffer.from("%PDF-1.4\n", "latin1");
  const bodyPrefix = Buffer.from(
    `1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n` +
      `2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n` +
      `3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n` +
      `4 0 obj << ${filterPart}/Length ${streamBytes.length} >>\nstream\n`,
    "latin1"
  );
  const bodySuffix = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return Buffer.concat([header, bodyPrefix, streamBytes, bodySuffix]);
}

describe("Recruiter question import (CSV & PDF) and question pool integration", () => {
  it("parses SAMPLE_QUESTIONS_CSV and evaluates candidate solutions against imported questions", () => {
    const parsed = parseQuestionsFromCsv(SAMPLE_QUESTIONS_CSV, 1_700_000_000_000);
    expect(parsed.ok).toBe(true);
    expect(parsed.questions).toHaveLength(2);
    expect(parsed.questions[0]).toMatchObject({
      title: "Reverse String",
      difficulty: "Easy",
      functionName: "reverseString",
      source: "csv",
    });
    expect(parsed.questions[0].testCases).toHaveLength(3);
    expect(parsed.questions[1].testCases).toHaveLength(3);

    const run = evaluateCasesPure({
      code: 'function reverseString(s) { return s.split("").reverse().join(""); }',
      question: parsed.questions[0],
      evaluateFn: compileRef,
    });
    expect(run.ok).toBe(true);
    expect(run.verdict).toBe("Accepted");
    expect(run.passedCount).toBe(3);

    const pool = getAllQuestions(parsed.questions);
    expect(pool.length).toBe(QUESTION_BANK.length + 2);
    expect(getQuestionById(parsed.questions[0].id, parsed.questions).title).toBe(
      "Reverse String"
    );

    const picked = pickRandomQuestion({
      env: {},
      randomFn: () => 0.999,
      extraQuestions: parsed.questions,
    });
    expect(picked.id).toBe(parsed.questions[1].id);
  });

  it("extracts text and questions from uncompressed and FlateDecode PDF buffers", () => {
    const pdfLines = [
      "Title: Sum Two Numbers",
      "Difficulty: Easy",
      "Function: sumTwo",
      "Prompt: Write a function sumTwo(a, b) that returns a + b.",
      "Description: Compute the integer sum of inputs a and b.",
      "Constraints: -1000 <= a, b <= 1000",
      "Test Cases: [2, 3]=>5 | [-1, 4]=>3 | [0, 0]=>0",
      "---",
      "Title: Factorial Zero",
      "Difficulty: Medium",
      "Function: factZero",
      "Prompt: Return trailing zeroes in n! for integer n.",
      'Test Cases: [{"args":[5],"expected":1,"isSample":true},{"args":[10],"expected":2,"isSample":false}]',
    ];

    for (const compress of [false, true]) {
      const buf = buildSyntheticPdfBuffer(pdfLines, compress);
      const extracted = extractTextFromPdfBuffer(buf);
      expect(extracted.ok).toBe(true);
      const parsed = parseQuestionsFromPdfText(extracted.text, 1_700_000_001_000);
      expect(parsed.ok).toBe(true);
      expect(parsed.questions).toHaveLength(2);
      expect(parsed.questions[0]).toMatchObject({
        title: "Sum Two Numbers",
        functionName: "sumTwo",
        source: "pdf",
      });
      expect(parsed.questions[0].testCases).toHaveLength(3);
      expect(parsed.questions[1].functionName).toBe("factZero");
      expect(parsed.questions[1].testCases[1].isSample).toBe(false);

      const evalRes = evaluateCasesPure({
        code: "function sumTwo(a, b) { return a + b; }",
        question: parsed.questions[0],
        evaluateFn: compileRef,
      });
      expect(evalRes.verdict).toBe("Accepted");
    }
  });

  it("rejects invalid CSV headers, missing functions, invalid test cases, and non-PDF buffers cleanly", () => {
    const badCsv = parseQuestionsFromCsv("title,difficulty\nOnly One,Easy");
    expect(badCsv.ok).toBe(false);

    const badFnCsv = parseQuestionsFromCsv(
      'title,function_name,prompt,test_cases\nBadFn,1invalid,"Prompt","[1]=>1"'
    );
    expect(badFnCsv.ok).toBe(false);

    const nonPdf = extractTextFromPdfBuffer(Buffer.from("not a pdf file"));
    expect(nonPdf.ok).toBe(false);

    const emptyPdf = extractTextFromPdfBuffer(Buffer.from("%PDF-1.4\n%%EOF"));
    expect(emptyPdf.ok).toBe(false);
  });
});
