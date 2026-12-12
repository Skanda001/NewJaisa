import { describe, expect, it, vi } from "vitest";
import {
  buildTestRunSummary,
  evaluateCasesPure,
  runQuestionTestCases,
} from "@/lib/client/codeRunner.js";
import {
  QUESTION_BANK,
  deepEqual,
  formatTestValue,
  getQuestionById,
  pickRandomQuestion,
} from "@/lib/services/questions.js";

const REFERENCE_SOLUTIONS = {
  "first-unique-char": `function firstUniqueChar(s) {
    const counts = new Map();
    for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
    for (const ch of s) if (counts.get(ch) === 1) return ch;
    return null;
  }`,
  "two-sum": `function twoSum(nums, target) {
    const seen = new Map();
    for (let i = 0; i < nums.length; i++) {
      const need = target - nums[i];
      if (seen.has(need)) return [seen.get(need), i];
      seen.set(nums[i], i);
    }
    return [];
  }`,
  "valid-palindrome": `function isPalindrome(s) {
    const clean = s.toLowerCase().replace(/[^a-z0-9]/g, "");
    let l = 0, r = clean.length - 1;
    while (l < r) {
      if (clean[l] !== clean[r]) return false;
      l++;
      r--;
    }
    return true;
  }`,
  "valid-anagram": `function isAnagram(s, t) {
    if (s.length !== t.length) return false;
    const counts = new Map();
    for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
    for (const ch of t) {
      const n = (counts.get(ch) || 0) - 1;
      if (n < 0) return false;
      counts.set(ch, n);
    }
    return true;
  }`,
  "max-subarray": `function maxSubArray(nums) {
    let best = nums[0], cur = nums[0];
    for (let i = 1; i < nums.length; i++) {
      cur = Math.max(nums[i], cur + nums[i]);
      best = Math.max(best, cur);
    }
    return best;
  }`,
};

function compileRef(code, fnName) {
  return new Function(`${code}\nreturn typeof ${fnName} === "function" ? ${fnName} : null;`)();
}

describe("LeetCode question bank & sandboxed test runner", () => {
  it("provides 5 distinct problems with valid reference solutions across all sample & hidden test cases", () => {
    expect(QUESTION_BANK.length).toBeGreaterThanOrEqual(5);
    expect(getQuestionById("unknown-id").id).toBe("first-unique-char");
    expect(getQuestionById("two-sum").functionName).toBe("twoSum");

    expect(pickRandomQuestion({ env: { ASSESSMENT_QUESTION_ID: "max-subarray" } }).id).toBe(
      "max-subarray"
    );
    expect(pickRandomQuestion({ env: {}, randomFn: () => 0.25 }).id).toBe("two-sum");

    expect(deepEqual([0, 1], [0, 1])).toBe(true);
    expect(deepEqual([0, 1], [1, 0])).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1 })).toBe(true);
    expect(formatTestValue(null)).toBe("null");

    for (const question of QUESTION_BANK) {
      const run = evaluateCasesPure({
        code: REFERENCE_SOLUTIONS[question.id],
        question,
        evaluateFn: compileRef,
      });
      expect(run.ok).toBe(true);
      expect(run.verdict).toBe("Accepted");
      expect(run.passedCount).toBe(question.testCases.length);
      expect(run.totalCount).toBe(question.testCases.length);
    }
  });

  it("handles syntax errors, missing functions, wrong answers, and infinite-loop timeout cleanly", async () => {
    const q = getQuestionById("two-sum");

    const missing = evaluateCasesPure({
      code: "function otherFn() { return 1; }",
      question: q,
      evaluateFn: compileRef,
    });
    expect(missing.ok).toBe(false);
    expect(missing.verdict).toBe("Missing Function");

    const syntaxErr = evaluateCasesPure({
      code: "function twoSum( { ",
      question: q,
      evaluateFn: compileRef,
    });
    expect(syntaxErr.ok).toBe(false);
    expect(syntaxErr.verdict).toBe("Compile Error");

    const wrong = evaluateCasesPure({
      code: "function twoSum() { return [9, 9]; }",
      question: q,
      evaluateFn: compileRef,
    });
    expect(wrong.verdict).toBe("Wrong Answer");
    expect(wrong.passedCount).toBe(0);

    expect(
      buildTestRunSummary([{ passed: true, error: null }, { passed: false, error: "Boom" }], "two-sum", 12)
    ).toMatchObject({
      verdict: "Runtime Error",
      passedCount: 1,
      totalCount: 2,
      runtimeMs: 12,
    });

    // Browser sandbox timeout cancels infinite loop and removes iframe.
    const listeners = new Map();
    const removeMock = vi.fn();
    const fakeIframe = {
      setAttribute: vi.fn(),
      style: {},
      addEventListener: vi.fn(),
      remove: removeMock,
      contentWindow: { postMessage: vi.fn() },
    };
    const res = await runQuestionTestCases({
      code: "function twoSum() { while(true){} }",
      question: q,
      timeoutMs: 15,
      win: {
        addEventListener: (ev, fn) => listeners.set(ev, fn),
        removeEventListener: (ev) => listeners.delete(ev),
      },
      doc: {
        createElement: () => fakeIframe,
        body: { appendChild: vi.fn() },
      },
    });
    expect(res.ok).toBe(false);
    expect(res.timedOut).toBe(true);
    expect(res.verdict).toBe("Time Limit Exceeded");
    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(0);
  });
});
