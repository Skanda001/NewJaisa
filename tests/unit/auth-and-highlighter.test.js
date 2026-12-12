import { describe, expect, it } from "vitest";
import {
  extractBearerToken,
  hashToken,
  verifyReviewerBasicAuth,
} from "@/lib/services/auth.js";
import {
  tokenizeJavaScript,
  tokenizeJavaScriptLines,
} from "@/lib/services/highlighter.js";

describe("Auth helpers and JavaScript syntax highlighter", () => {
  it("UC-01 & UC-06: extracts bearer tokens and verifies HTTP Basic reviewer credentials", () => {
    expect(extractBearerToken("Bearer abc123")).toBe("abc123");
    expect(extractBearerToken("bearer  xyz ")).toBe("xyz");
    expect(extractBearerToken("Basic abc")).toBeNull();
    expect(hashToken("abc")).toBe(hashToken("abc"));

    const validHeader =
      "Basic " + Buffer.from("reviewer:secret-pass", "utf8").toString("base64");
    const wrongHeader =
      "Basic " + Buffer.from("reviewer:wrong-pass", "utf8").toString("base64");
    const emptyUserHeader =
      "Basic " + Buffer.from(":secret-pass", "utf8").toString("base64");

    // Denies access when REVIEWER_PASSWORD is unset or empty.
    expect(verifyReviewerBasicAuth(validHeader, "")).toBe(false);
    expect(verifyReviewerBasicAuth(validHeader, undefined)).toBe(false);

    expect(verifyReviewerBasicAuth(validHeader, "secret-pass")).toBe(true);
    expect(verifyReviewerBasicAuth(wrongHeader, "secret-pass")).toBe(false);
    expect(verifyReviewerBasicAuth(emptyUserHeader, "secret-pass")).toBe(false);
    expect(verifyReviewerBasicAuth("Bearer token", "secret-pass")).toBe(false);
  });

  it("UC-06: highlighter tokenizes JavaScript without modifying the underlying text", () => {
    const samples = [
      "",
      `function firstUniqueChar(s) {\n  // check "counts"\n  const map = new Map();\n  /* multi\n     line */\n  for (const ch of s) {\n    map.set(ch, (map.get(ch) || 0) + 1);\n  }\n  return null;\n}`,
      `const x = '\\'escaped\\'';\nconst y = \`hello \${1 + 2}\`;\nconst html = "<script>alert(1)</script>";`,
    ];

    for (const sample of samples) {
      const tokens = tokenizeJavaScript(sample);
      expect(tokens.map((t) => t.value).join("")).toBe(sample);

      const lines = tokenizeJavaScriptLines(sample);
      const rebuilt = lines
        .map((lineTokens) => lineTokens.map((t) => t.value).join(""))
        .join("\n");
      expect(rebuilt).toBe(sample);
    }
  });
});
