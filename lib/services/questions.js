export const DEFAULT_QUESTION_ID = "first-unique-char";

export const QUESTION_BANK = Object.freeze([
  {
    id: "first-unique-char",
    title: "First Unique Character in a String",
    difficulty: "Easy",
    functionName: "firstUniqueChar",
    prompt:
      "Write a JavaScript function firstUniqueChar(s) that returns the first non-repeating character, or null if there is none.",
    description:
      "Given a string s, find the first character that appears only once in the string and return that character. If every character repeats or the string is empty, return null.",
    examples: [
      {
        input: 's = "leetcode"',
        output: '"l"',
        explanation: "'l' appears once and is the earliest non-repeating character.",
      },
      {
        input: 's = "loveleetcode"',
        output: '"v"',
        explanation: "'v' is the first character with frequency 1.",
      },
      {
        input: 's = "aabb"',
        output: "null",
        explanation: "Every character repeats.",
      },
    ],
    constraints: [
      "0 <= s.length <= 10^5",
      "s may contain uppercase/lowercase letters, digits, or symbols (case-sensitive).",
    ],
    starterCode: `function firstUniqueChar(s) {
  // Write your solution here

}
`,
    testCases: [
      { id: "tc-1", label: "Case 1", args: ["leetcode"], expected: "l", isSample: true },
      { id: "tc-2", label: "Case 2", args: ["loveleetcode"], expected: "v", isSample: true },
      { id: "tc-3", label: "Case 3", args: ["aabb"], expected: null, isSample: true },
      { id: "tc-4", label: "Hidden 1", args: [""], expected: null, isSample: false },
      { id: "tc-5", label: "Hidden 2", args: ["abacabad"], expected: "c", isSample: false },
    ],
  },
  {
    id: "two-sum",
    title: "Two Sum",
    difficulty: "Easy",
    functionName: "twoSum",
    prompt:
      "Given an array of integers nums and an integer target, write a JavaScript function twoSum(nums, target) that returns indices of the two numbers adding up to target.",
    description:
      "Assume that each input has exactly one valid pair of indices [i, j] with i < j, and you may not use the same element twice. Return the two indices as a 2-element array [i, j].",
    examples: [
      {
        input: "nums = [2, 7, 11, 15], target = 9",
        output: "[0, 1]",
        explanation: "nums[0] + nums[1] == 2 + 7 == 9.",
      },
      {
        input: "nums = [3, 2, 4], target = 6",
        output: "[1, 2]",
        explanation: "nums[1] + nums[2] == 2 + 4 == 6.",
      },
      {
        input: "nums = [3, 3], target = 6",
        output: "[0, 1]",
        explanation: "nums[0] + nums[1] == 3 + 3 == 6.",
      },
    ],
    constraints: [
      "2 <= nums.length <= 10^4",
      "-10^9 <= nums[i], target <= 10^9",
      "Exactly one valid answer exists for every input.",
    ],
    starterCode: `function twoSum(nums, target) {
  // Write your solution here

}
`,
    testCases: [
      { id: "tc-1", label: "Case 1", args: [[2, 7, 11, 15], 9], expected: [0, 1], isSample: true },
      { id: "tc-2", label: "Case 2", args: [[3, 2, 4], 6], expected: [1, 2], isSample: true },
      { id: "tc-3", label: "Case 3", args: [[3, 3], 6], expected: [0, 1], isSample: true },
      { id: "tc-4", label: "Hidden 1", args: [[-3, 4, 3, 90], 0], expected: [0, 2], isSample: false },
      { id: "tc-5", label: "Hidden 2", args: [[1, 5, 8, 12], 20], expected: [2, 3], isSample: false },
    ],
  },
  {
    id: "valid-palindrome",
    title: "Valid Palindrome",
    difficulty: "Easy",
    functionName: "isPalindrome",
    prompt:
      "Write a JavaScript function isPalindrome(s) returning true if s is a palindrome after lowercasing and removing non-alphanumeric characters, or false otherwise.",
    description:
      "A phrase is a palindrome if, after converting all uppercase letters into lowercase letters and removing all non-alphanumeric characters (keep only a-z and 0-9), it reads the same forward and backward.",
    examples: [
      {
        input: 's = "A man, a plan, a canal: Panama"',
        output: "true",
        explanation: '"amanaplanacanalpanama" is a palindrome.',
      },
      {
        input: 's = "race a car"',
        output: "false",
        explanation: '"raceacar" is not a palindrome.',
      },
      {
        input: 's = " "',
        output: "true",
        explanation: "Empty string after stripping reads identical both ways.",
      },
    ],
    constraints: [
      "1 <= s.length <= 2 * 10^5",
      "s consists only of printable ASCII characters.",
    ],
    starterCode: `function isPalindrome(s) {
  // Write your solution here

}
`,
    testCases: [
      {
        id: "tc-1",
        label: "Case 1",
        args: ["A man, a plan, a canal: Panama"],
        expected: true,
        isSample: true,
      },
      { id: "tc-2", label: "Case 2", args: ["race a car"], expected: false, isSample: true },
      { id: "tc-3", label: "Case 3", args: [" "], expected: true, isSample: true },
      { id: "tc-4", label: "Hidden 1", args: ["0P"], expected: false, isSample: false },
      { id: "tc-5", label: "Hidden 2", args: ["No 'x' in Nixon"], expected: true, isSample: false },
    ],
  },
  {
    id: "valid-anagram",
    title: "Valid Anagram",
    difficulty: "Easy",
    functionName: "isAnagram",
    prompt:
      "Write a JavaScript function isAnagram(s, t) that returns true if t is an anagram of s, and false otherwise.",
    description:
      "Given two strings s and t, return true if t uses the exact same characters with the exact same frequencies as s, or false otherwise.",
    examples: [
      {
        input: 's = "anagram", t = "nagaram"',
        output: "true",
        explanation: "Both contain 3 a's, 1 n, 1 g, 1 r, 1 m.",
      },
      {
        input: 's = "rat", t = "car"',
        output: "false",
        explanation: "'t' vs 'c' mismatch.",
      },
      {
        input: 's = "listen", t = "silent"',
        output: "true",
        explanation: "Identical character counts.",
      },
    ],
    constraints: [
      "1 <= s.length, t.length <= 5 * 10^4",
      "s and t consist of lowercase English letters.",
    ],
    starterCode: `function isAnagram(s, t) {
  // Write your solution here

}
`,
    testCases: [
      { id: "tc-1", label: "Case 1", args: ["anagram", "nagaram"], expected: true, isSample: true },
      { id: "tc-2", label: "Case 2", args: ["rat", "car"], expected: false, isSample: true },
      { id: "tc-3", label: "Case 3", args: ["listen", "silent"], expected: true, isSample: true },
      { id: "tc-4", label: "Hidden 1", args: ["ab", "a"], expected: false, isSample: false },
      { id: "tc-5", label: "Hidden 2", args: ["aacc", "ccac"], expected: false, isSample: false },
    ],
  },
  {
    id: "max-subarray",
    title: "Maximum Subarray",
    difficulty: "Medium",
    functionName: "maxSubArray",
    prompt:
      "Given an integer array nums, write a JavaScript function maxSubArray(nums) that returns the largest sum of any contiguous non-empty subarray.",
    description:
      "Find a contiguous non-empty subarray within nums whose elements have the maximum possible sum, and return that integer sum.",
    examples: [
      {
        input: "nums = [-2, 1, -3, 4, -1, 2, 1, -5, 4]",
        output: "6",
        explanation: "The subarray [4, -1, 2, 1] has the largest sum 6.",
      },
      {
        input: "nums = [1]",
        output: "1",
        explanation: "Single element subarray [1].",
      },
      {
        input: "nums = [5, 4, -1, 7, 8]",
        output: "23",
        explanation: "The entire array [5, 4, -1, 7, 8] sums to 23.",
      },
    ],
    constraints: [
      "1 <= nums.length <= 10^5",
      "-10^4 <= nums[i] <= 10^4",
    ],
    starterCode: `function maxSubArray(nums) {
  // Write your solution here

}
`,
    testCases: [
      {
        id: "tc-1",
        label: "Case 1",
        args: [[-2, 1, -3, 4, -1, 2, 1, -5, 4]],
        expected: 6,
        isSample: true,
      },
      { id: "tc-2", label: "Case 2", args: [[1]], expected: 1, isSample: true },
      { id: "tc-3", label: "Case 3", args: [[5, 4, -1, 7, 8]], expected: 23, isSample: true },
      { id: "tc-4", label: "Hidden 1", args: [[-5, -2, -9]], expected: -2, isSample: false },
      { id: "tc-5", label: "Hidden 2", args: [[8, -19, 5, -4, 20]], expected: 21, isSample: false },
    ],
  },
]);

/**
 * Convert a SQLite custom_questions row into a normalized coding question object.
 */
export function mapRowToQuestion(row) {
  if (!row) {
    return null;
  }
  const safeParse = (raw, fallback) => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    id: row.id,
    title: row.title,
    difficulty: row.difficulty || "Easy",
    functionName: row.function_name,
    prompt: row.prompt,
    description: row.description || row.prompt,
    examples: safeParse(row.examples_json, []),
    constraints: safeParse(row.constraints_json, []),
    starterCode: row.starter_code,
    testCases: safeParse(row.test_cases_json, []),
    isCustom: true,
    source: row.source || "csv",
    createdAt: row.created_at ?? null,
  };
}

/**
 * Return built-in coding problems plus any custom recruiter-uploaded questions.
 */
export function getAllQuestions(extraQuestions = []) {
  if (!Array.isArray(extraQuestions) || extraQuestions.length === 0) {
    return QUESTION_BANK;
  }
  return [...QUESTION_BANK, ...extraQuestions];
}

/**
 * Look up a coding problem by ID across built-in and custom questions, falling back to default.
 */
export function getQuestionById(id, extraQuestions = []) {
  const pool = getAllQuestions(extraQuestions);
  if (typeof id === "string") {
    const match = pool.find((q) => q.id === id);
    if (match) {
      return match;
    }
  }
  return QUESTION_BANK[0];
}

/**
 * Pick a random coding problem from the bank (or honor explicit env ASSESSMENT_QUESTION_ID when set).
 */
export function pickRandomQuestion({
  env = typeof process !== "undefined" ? process.env : {},
  randomFn = Math.random,
  extraQuestions = [],
} = {}) {
  const pool = getAllQuestions(extraQuestions);
  const configuredId = env?.ASSESSMENT_QUESTION_ID;
  if (typeof configuredId === "string" && configuredId.trim().length > 0) {
    const forced = pool.find((q) => q.id === configuredId.trim());
    if (forced) {
      return forced;
    }
  }
  const index = Math.floor(randomFn() * pool.length) % pool.length;
  return pool[Math.max(0, index)];
}

/**
 * Deep equality check supporting primitives, arrays, and plain objects.
 */
export function deepEqual(a, b) {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a !== typeof b || a === null || b === null) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (typeof a === "object") {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    for (const key of keysA) {
      if (
        !Object.prototype.hasOwnProperty.call(b, key) ||
        !deepEqual(a[key], b[key])
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/**
 * Format JS values cleanly for LeetCode-style input/output inspection.
 */
export function formatTestValue(val) {
  if (val === undefined) {
    return "undefined";
  }
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}
