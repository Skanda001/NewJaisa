import { SUPPORTED_LANGUAGES } from "./constants.js";

export const LANGUAGE_META = Object.freeze({
  javascript: {
    id: "javascript",
    label: "JavaScript",
    shortLabel: "JS",
    placeholder: "JavaScript Solution",
  },
  python: {
    id: "python",
    label: "Python 3",
    shortLabel: "Python",
    placeholder: "Python 3 Solution",
  },
  java: {
    id: "java",
    label: "Java",
    shortLabel: "Java",
    placeholder: "Java Solution",
  },
  cpp: {
    id: "cpp",
    label: "C++17",
    shortLabel: "C++",
    placeholder: "C++17 Solution",
  },
});

const PROBLEM_SIGNATURES = {
  "first-unique-char": {
    params: [{ name: "s", type: "string" }],
    returnType: "nullable_string",
  },
  "two-sum": {
    params: [
      { name: "nums", type: "int[]" },
      { name: "target", type: "int" },
    ],
    returnType: "int[]",
  },
  "valid-palindrome": {
    params: [{ name: "s", type: "string" }],
    returnType: "boolean",
  },
  "valid-anagram": {
    params: [
      { name: "s", type: "string" },
      { name: "t", type: "string" },
    ],
    returnType: "boolean",
  },
  "max-subarray": {
    params: [{ name: "nums", type: "int[]" }],
    returnType: "int",
  },
};

export function normalizeLanguage(lang) {
  if (typeof lang !== "string") {
    return "javascript";
  }
  const clean = lang.trim().toLowerCase();
  return SUPPORTED_LANGUAGES.includes(clean) ? clean : "javascript";
}

export function isValidLanguage(lang) {
  return typeof lang === "string" && SUPPORTED_LANGUAGES.includes(lang.trim().toLowerCase());
}

export function getLanguageLabel(lang) {
  const id = normalizeLanguage(lang);
  return LANGUAGE_META[id]?.label ?? "JavaScript";
}

function inferValueType(val) {
  if (typeof val === "boolean") return "boolean";
  if (typeof val === "number") return Number.isInteger(val) ? "int" : "double";
  if (typeof val === "string") return "string";
  if (Array.isArray(val)) {
    if (val.every((item) => typeof item === "number")) {
      return val.every((item) => Number.isInteger(item)) ? "int[]" : "double[]";
    }
    if (val.every((item) => typeof item === "string")) {
      return "string[]";
    }
  }
  return "string";
}

/**
 * Derive typed parameter and return specs for built-in or custom imported questions.
 */
export function getQuestionSignature(question) {
  if (question?.id && PROBLEM_SIGNATURES[question.id]) {
    return PROBLEM_SIGNATURES[question.id];
  }
  const cases = Array.isArray(question?.testCases) ? question.testCases : [];
  const sample = cases[0];
  const args = Array.isArray(sample?.args) ? sample.args : [];
  const params = args.map((arg, idx) => ({
    name: args.length === 1 ? "arg" : `arg${idx + 1}`,
    type: inferValueType(arg),
  }));

  let returnType = "int";
  const hasNullExpected = cases.some((c) => c.expected === null);
  if (sample && sample.expected !== undefined && sample.expected !== null) {
    returnType = inferValueType(sample.expected);
  }
  if (hasNullExpected && returnType === "string") {
    returnType = "nullable_string";
  }

  return { params, returnType };
}

function toJavaType(type) {
  switch (type) {
    case "int":
      return "int";
    case "double":
      return "double";
    case "boolean":
      return "boolean";
    case "string":
    case "nullable_string":
      return "String";
    case "int[]":
      return "int[]";
    case "double[]":
      return "double[]";
    case "string[]":
      return "String[]";
    default:
      return "String";
  }
}

function toCppType(type) {
  switch (type) {
    case "int":
      return "int";
    case "double":
      return "double";
    case "boolean":
      return "bool";
    case "string":
    case "nullable_string":
      return "string";
    case "int[]":
      return "vector<int>";
    case "double[]":
      return "vector<double>";
    case "string[]":
      return "vector<string>";
    default:
      return "string";
  }
}

/**
 * Return idiomatic starter code for a coding problem in the selected language.
 */
export function getStarterCodeForLanguage(question, language = "javascript") {
  const lang = normalizeLanguage(language);
  if (lang === "javascript") {
    return (
      question?.starterCode ||
      `function ${question?.functionName || "solve"}() {\n  // Write your solution here\n\n}\n`
    );
  }

  const fnName = question?.functionName || "solve";
  const sig = getQuestionSignature(question);
  const paramNames = sig.params.map((p) => p.name);

  if (lang === "python") {
    return `def ${fnName}(${paramNames.join(", ")}):\n    # Write your solution here\n    pass\n`;
  }

  if (lang === "java") {
    const javaParams = sig.params
      .map((p) => `${toJavaType(p.type)} ${p.name}`)
      .join(", ");
    const retType = toJavaType(sig.returnType);
    const defaultRet =
      retType === "int"
        ? "return 0;"
        : retType === "double"
        ? "return 0.0;"
        : retType === "boolean"
        ? "return false;"
        : retType === "int[]"
        ? "return new int[0];"
        : retType === "double[]"
        ? "return new double[0];"
        : retType === "String[]"
        ? "return new String[0];"
        : "return null;";
    return `class Solution {\n    public ${retType} ${fnName}(${javaParams}) {\n        // Write your solution here\n        ${defaultRet}\n    }\n}\n`;
  }

  // cpp
  const cppParams = sig.params
    .map((p) => {
      const t = toCppType(p.type);
      return t.startsWith("vector<") || t === "string" ? `${t} ${p.name}` : `${t} ${p.name}`;
    })
    .join(", ");
  const retType = toCppType(sig.returnType);
  const note =
    sig.returnType === "nullable_string"
      ? ' // return "" if none'
      : "";
  const defaultRet =
    retType === "int"
      ? "return 0;"
      : retType === "double"
      ? "return 0.0;"
      : retType === "bool"
      ? "return false;"
      : retType === "string"
      ? 'return "";'
      : "return {};";
  return `#include <bits/stdc++.h>\nusing namespace std;\n\nclass Solution {\npublic:\n    ${retType} ${fnName}(${cppParams}) {${note}\n        // Write your solution here\n        ${defaultRet}\n    }\n};\n`;
}
