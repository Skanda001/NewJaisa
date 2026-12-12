import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const PORT = 3103;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const REVIEWER_PASSWORD = "walkthrough-reviewer-pass";
const DB_PATH = "./data/walkthrough-screenshots.db";
const SCREENSHOT_DIR = path.resolve(process.cwd(), "docs", "screenshots");

function cleanupDb() {
  for (const suffix of ["", "-wal", "-shm"]) {
    fs.rmSync(path.resolve(process.cwd(), `${DB_PATH}${suffix}`), {
      force: true,
    });
  }
  fs.rmSync(
    path.resolve(process.cwd(), "./data/walkthrough-screenshots-logs"),
    { recursive: true, force: true }
  );
}

async function waitForServer(url, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for server at ${url}`);
}

const SOLUTIONS = {
  "first-unique-char": [
    "function firstUniqueChar(s) {",
    "  const counts = new Map();",
    "  for (const ch of s) {",
    "    counts.set(ch, (counts.get(ch) || 0) + 1);",
    "  }",
    "  for (const ch of s) {",
    "    if (counts.get(ch) === 1) {",
    "      return ch;",
    "    }",
    "  }",
    "  return null;",
    "}",
  ].join("\n"),
  "two-sum": [
    "function twoSum(nums, target) {",
    "  const seen = new Map();",
    "  for (let i = 0; i < nums.length; i++) {",
    "    const need = target - nums[i];",
    "    if (seen.has(need)) return [seen.get(need), i];",
    "    seen.set(nums[i], i);",
    "  }",
    "  return [];",
    "}",
  ].join("\n"),
  "valid-palindrome": [
    "function isPalindrome(s) {",
    '  const clean = s.toLowerCase().replace(/[^a-z0-9]/g, "");',
    '  return clean === clean.split("").reverse().join("");',
    "}",
  ].join("\n"),
  "valid-anagram": [
    "function isAnagram(s, t) {",
    "  if (s.length !== t.length) return false;",
    "  const counts = new Map();",
    "  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);",
    "  for (const ch of t) {",
    "    const n = (counts.get(ch) || 0) - 1;",
    "    if (n < 0) return false;",
    "    counts.set(ch, n);",
    "  }",
    "  return true;",
    "}",
  ].join("\n"),
  "max-subarray": [
    "function maxSubArray(nums) {",
    "  let best = nums[0], cur = nums[0];",
    "  for (let i = 1; i < nums.length; i++) {",
    "    cur = Math.max(nums[i], cur + nums[i]);",
    "    best = Math.max(best, cur);",
    "  }",
    "  return best;",
    "}",
  ].join("\n"),
};

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  cleanupDb();

  const server = spawn(
    process.execPath,
    ["./node_modules/next/dist/bin/next", "start", "-p", String(PORT), "-H", "127.0.0.1"],
    {
      stdio: "pipe",
      env: {
        ...process.env,
        DATABASE_PATH: DB_PATH,
        REVIEWER_PASSWORD,
        ASSESSMENT_DURATION_SECONDS: "900",
      },
    }
  );

  try {
    await waitForServer(BASE_URL);
    const browser = await chromium.launch({
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    });

    try {
      // 1-3: Candidate onboarding -> workspace -> submitted
      const candidateCtx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        permissions: ["camera", "microphone"],
      });
      const page = await candidateCtx.newPage();

      await page.goto(BASE_URL);
      await page.getByLabel("Full Name").fill("Ada Lovelace");
      await page.getByLabel("Email Address").fill("ada.walkthrough@example.com");
      await page.getByRole("checkbox").check();
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "01-onboarding.png"),
        fullPage: true,
      });

      const startResp = page.waitForResponse(
        (res) =>
          res.url().includes("/api/sessions/start") && res.status() === 201
      );
      await page.getByRole("button", { name: "Start Assessment" }).click();
      const { sessionId, questionId } = await (await startResp).json();

      await page.waitForURL(`${BASE_URL}/assessment`);
      const editor = page.getByLabel("JavaScript code editor");
      await editor.waitFor({ state: "visible" });
      await page
        .getByText("Monitoring active")
        .waitFor({ state: "visible" });
      await page
        .getByText("Mic", { exact: true })
        .waitFor({ state: "visible" });

      const sampleSolution = SOLUTIONS[questionId] ?? SOLUTIONS["first-unique-char"];
      await editor.fill(sampleSolution);
      await page.getByRole("button", { name: "Run Tests" }).click();
      await page
        .getByText("Accepted (5 / 5 passed)")
        .waitFor({ state: "visible" });

      // Record representative telemetry events for audit screenshot.
      await page.evaluate(() => {
        window.dispatchEvent(new Event("blur"));
        window.dispatchEvent(new Event("focus"));
      });
      await editor.evaluate((el, text) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", text);
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true,
          })
        );
      }, sampleSolution);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "02-workspace.png"),
        fullPage: true,
      });

      await page.getByRole("button", { name: "Submit Assessment" }).click();
      await page
        .getByRole("heading", { name: "TestX Assessment Submitted" })
        .waitFor({ state: "visible" });

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, "03-submitted.png"),
        fullPage: true,
      });
      await candidateCtx.close();

      // 4: Offline retry state screenshot
      const offlineCtx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        permissions: ["camera", "microphone"],
      });
      const offlinePage = await offlineCtx.newPage();
      await offlinePage.goto(BASE_URL);
      await offlinePage.getByLabel("Full Name").fill("Grace Hopper");
      await offlinePage
        .getByLabel("Email Address")
        .fill("grace.walkthrough@example.com");
      await offlinePage.getByRole("checkbox").check();
      await offlinePage.getByRole("button", { name: "Start Assessment" }).click();
      await offlinePage.waitForURL(`${BASE_URL}/assessment`);
      await offlinePage
        .getByLabel("JavaScript code editor")
        .fill("function firstUniqueChar(s) { return s[0] ?? null; }");

      await offlineCtx.setOffline(true);
      await offlinePage.getByRole("button", { name: "Submit Assessment" }).click();
      await offlinePage
        .getByRole("alert")
        .filter({ hasText: "cached locally" })
        .waitFor({ state: "visible" });
      await offlinePage.screenshot({
        path: path.join(SCREENSHOT_DIR, "04-offline-retry.png"),
        fullPage: true,
      });
      await offlineCtx.close();

      // Create an active In-Progress session so the roster displays multiple status tags.
      await fetch(`${BASE_URL}/api/sessions/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Alan Turing",
          email: "alan.walkthrough@example.com",
          consent: true,
        }),
      });

      // 5-6: Reviewer roster and session audit views
      const reviewerCtx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        httpCredentials: {
          username: "reviewer",
          password: REVIEWER_PASSWORD,
        },
      });
      const revPage = await reviewerCtx.newPage();
      await revPage.goto(`${BASE_URL}/reviewer`);
      await revPage
        .getByRole("heading", {
          name: "Assessment History & Integrity Reports",
        })
        .waitFor({ state: "visible" });
      await revPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "05-reviewer-roster.png"),
        fullPage: true,
      });

      await revPage.goto(`${BASE_URL}/reviewer/sessions/${sessionId}`);
      await revPage
        .getByRole("heading", { name: "Ada Lovelace" })
        .waitFor({ state: "visible" });
      await revPage.getByLabel("Score (0–100)").fill("96");
      await revPage.getByRole("button", { name: "Save Score" }).click();
      await revPage
        .getByText("Score saved (96 / 100).")
        .waitFor({ state: "visible" });
      await revPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "06-reviewer-audit.png"),
        fullPage: true,
      });
      await reviewerCtx.close();
    } finally {
      await browser.close();
    }
  } finally {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.kill();
    await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
    cleanupDb();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
