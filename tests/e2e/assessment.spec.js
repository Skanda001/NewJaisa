import { expect, test } from "@playwright/test";
import {
  E2E_REVIEWER_PASSWORD,
  MAIN_BASE_URL,
  SHORT_BASE_URL,
} from "./constants.cjs";

const SOLUTIONS = {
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
  return clean === clean.split("").reverse().join("");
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

function uniqueEmail(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

function basicAuthHeader(password, username = "reviewer") {
  return (
    "Basic " +
    Buffer.from(`${username}:${password}`, "utf8").toString("base64")
  );
}

test.describe("TestX Proctored Assessment E2E", () => {
  test("UC-01: Empty, whitespace, invalid, or denied camera onboarding prevents session start", async ({
    page,
    browser,
  }) => {
    await page.goto(MAIN_BASE_URL);

    const startBtn = page.getByRole("button", { name: "Start Assessment" });
    await expect(startBtn).toBeDisabled();

    await page.getByLabel("Full Name").fill("   ");
    await page.getByLabel("Email Address").fill("not-an-email");
    await page.getByRole("checkbox").check();

    await expect(startBtn).toBeEnabled();
    await startBtn.click();

    await expect(page.getByText("Name is required.")).toBeVisible();
    await expect(
      page.getByText("Please enter a valid email address.")
    ).toBeVisible();
    await expect(page).toHaveURL(`${MAIN_BASE_URL}/`);

    const active = await page.evaluate(() =>
      window.localStorage.getItem("proctor:activeSession")
    );
    expect(active).toBeNull();

    // Denied camera access blocks session start so clock cannot begin without proctoring access.
    const deniedCtx = await browser.newContext({ permissions: [] });
    const deniedPage = await deniedCtx.newPage();
    try {
      await deniedPage.addInitScript(() => {
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: {
            getUserMedia: async () => {
              const err = new Error("Permission denied");
              err.name = "NotAllowedError";
              throw err;
            },
          },
        });
      });
      await deniedPage.goto(MAIN_BASE_URL);
      await deniedPage.getByLabel("Full Name").fill("Denied Camera");
      await deniedPage.getByLabel("Email Address").fill(uniqueEmail("denied"));
      await deniedPage.getByRole("checkbox").check();
      await deniedPage.getByRole("button", { name: "Start Assessment" }).click();

      await expect(
        deniedPage
          .getByRole("alert")
          .filter({ hasText: "Camera permission was denied" })
      ).toBeVisible();
      await expect(deniedPage).toHaveURL(`${MAIN_BASE_URL}/`);
    } finally {
      await deniedCtx.close();
    }
  });

  test("UC-01, UC-02, UC-03, UC-06: Happy path (start -> focus switch -> paste -> submit -> reviewer verifies)", async ({
    page,
    browser,
  }) => {
    const email = uniqueEmail("happy");
    const candidateName = "Happy Candidate";

    await page.goto(MAIN_BASE_URL);
    await expect(
      page.getByRole("link", { name: /Reviewer Dashboard/ })
    ).toBeVisible();
    await page.getByLabel("Full Name").fill(candidateName);
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();

    const startRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/sessions/start") && res.status() === 201
    );
    await page.getByRole("button", { name: "Start Assessment" }).click();
    const startJson = await (await startRespPromise).json();

    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    await expect(
      page.getByRole("heading", { name: startJson.questionData.title })
    ).toBeVisible();
    await expect(page.getByText(startJson.question)).toBeVisible();
    await expect(page.getByRole("tab", { name: "Description" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /Test Cases/ })).toBeVisible();
    await expect(page.getByText("Monitoring active")).toBeVisible();
    await expect(page.getByText("Mic", { exact: true })).toBeVisible();
    // Candidate must NEVER see a camera preview or captured proof images.
    await expect(page.locator("video")).toHaveCount(1);
    const hiddenFeedBox = await page.locator("video").evaluate((el) => ({
      opacity: getComputedStyle(el).opacity,
      left: getComputedStyle(el).left,
      readyState: el.readyState,
      videoWidth: el.videoWidth,
    }));
    expect(Number(hiddenFeedBox.opacity)).toBeLessThan(0.01);
    expect(hiddenFeedBox.videoWidth).toBeGreaterThan(0);
    await expect(page.getByAltText(/snapshot|proof/i)).toHaveCount(0);

    const timer = page.getByRole("timer");
    await expect(timer).toHaveText(/^(15:00|14:5\d)$/);

    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();

    // Test Tab indentation cleanly, then fill solution & run LeetCode test cases.
    await editor.fill("function testIndent() {\n");
    await editor.press("Tab");
    await editor.type("return null;\n}");
    await expect(editor).toHaveValue(
      "function testIndent() {\n  return null;\n}"
    );

    const workingSolution = SOLUTIONS[startJson.questionId];
    expect(workingSolution).toBeTruthy();
    await editor.fill(workingSolution);
    await page.getByRole("button", { name: "Run Tests" }).click();
    await expect(
      page.getByText("Accepted (5 / 5 passed)")
    ).toBeVisible();

    // UC-02: Dispatch window blur and focus events.
    await page.evaluate(() => {
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new Event("focus"));
    });

    // UC-03: Dispatch copy and paste events (>100 characters).
    await editor.evaluate((el) => {
      el.setSelectionRange(0, 24);
      el.dispatchEvent(new ClipboardEvent("copy", { bubbles: true }));
    });
    const pastedText = "a".repeat(115);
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
    }, pastedText);

    await page.getByRole("button", { name: "Submit Assessment" }).click();
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible();

    // Verify token and draft were cleared from localStorage.
    const remainingStorage = await page.evaluate(() => ({
      active: window.localStorage.getItem("proctor:activeSession"),
      keys: Object.keys(window.localStorage),
    }));
    expect(remainingStorage.active).toBeNull();
    expect(
      remainingStorage.keys.some((k) => k.endsWith(":draft"))
    ).toBe(false);

    // Verify unauthenticated reviewer access is blocked with 401.
    const unauthRes = await page.request.get(`${MAIN_BASE_URL}/reviewer`);
    expect(unauthRes.status()).toBe(401);

    // UC-06: Open reviewer portal with HTTP Basic credentials and verify audit.
    const reviewerContext = await browser.newContext({
      httpCredentials: {
        username: "reviewer",
        password: E2E_REVIEWER_PASSWORD,
      },
    });
    const reviewerPage = await reviewerContext.newPage();

    try {
      await reviewerPage.goto(`${MAIN_BASE_URL}/reviewer`);
      const row = reviewerPage.locator("tr", { hasText: email });
      await expect(row).toBeVisible();
      await expect(row).toContainText("Submitted");
      await expect(row).toContainText("Not scored");
      await expect(row).toContainText(/[2-9]\d* flagged/);
      await expect(row).toContainText("Blurs: 1");
      await expect(row).toContainText("Large Pastes: 1");
      await expect(row).toContainText("Copies: 1");
      await expect(row).toContainText("Proof Pics: 3");
      await expect(row.locator("img").first()).toBeVisible();

      await row.getByRole("button", { name: "Quick Report" }).click();
      await expect(
        reviewerPage.getByText("Submitted Solution Preview")
      ).toBeVisible();
      await expect(
        reviewerPage.getByText("Violation Camera Proof")
      ).toBeVisible();

      await row.getByRole("link", { name: "View Audit" }).click();
      await expect(reviewerPage).toHaveURL(
        new RegExp(`${MAIN_BASE_URL}/reviewer/sessions/[0-9a-f-]+`)
      );

      await expect(reviewerPage.getByText(candidateName)).toBeVisible();
      await expect(
        reviewerPage.getByText("Accepted (5/5)")
      ).toBeVisible();
      await expect(
        reviewerPage.getByRole("region", { name: "Submitted code" })
      ).toContainText(startJson.questionData.functionName);

      const proofRegion = reviewerPage.getByRole("region", {
        name: "Violation camera proof",
      });
      await expect(proofRegion).toContainText("3 photos captured");
      await expect(
        proofRegion.getByText("Tab / Window Switch")
      ).toBeVisible();
      await expect(
        proofRegion.getByText("Large Paste / Drop (>100 chars)")
      ).toBeVisible();
      const firstProofLoaded = await proofRegion
        .locator("img")
        .first()
        .evaluate((img) => img.complete && img.naturalWidth > 0);
      expect(firstProofLoaded).toBe(true);

      await expect(
        reviewerPage.getByText("Focus Lost (integrity_blur)")
      ).toBeVisible();
      await expect(
        reviewerPage.getByText("Focus Regained (integrity_focus)")
      ).toBeVisible();
      await expect(
        reviewerPage.getByText("Clipboard Copy (24 characters)")
      ).toBeVisible();
      await expect(
        reviewerPage.getByText("Clipboard Paste (115 characters)")
      ).toBeVisible();
      await expect(
        reviewerPage
          .getByText("Violation Proof — Tab / Window Switch")
          .first()
      ).toBeVisible();
      await expect(
        reviewerPage.getByText("Paste or drop over 100 characters")
      ).toBeVisible();
      await expect(
        reviewerPage.getByRole("link", { name: "Download Session Log (.jsonl)" })
      ).toBeVisible();

      // Set score and verify persistence across reload.
      await reviewerPage.getByLabel("Score (0–100)").fill("95");
      await reviewerPage.getByRole("button", { name: "Save Score" }).click();
      await expect(reviewerPage.getByText("Score saved (95 / 100).")).toBeVisible();

      await reviewerPage.reload();
      await expect(reviewerPage.getByText("95 / 100")).toBeVisible();
    } finally {
      await reviewerContext.close();
    }
  });

  test("UC-02: Refresh mid-test preserves draft and clock without spurious blur", async ({
    page,
  }) => {
    const email = uniqueEmail("refresh");

    await page.goto(MAIN_BASE_URL);
    await page.getByLabel("Full Name").fill("Refresh Candidate");
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();

    const startRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/sessions/start") && res.status() === 201
    );
    await page.getByRole("button", { name: "Start Assessment" }).click();
    const { sessionId } = await (await startRespPromise).json();

    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();

    const draftText = "function firstUniqueChar(s) { return s[0] || null; }";
    await editor.fill(draftText);
    await expect(page.getByText("Monitoring active")).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    await expect(page.getByLabel("JavaScript code editor")).toHaveValue(
      draftText
    );

    await page.getByRole("button", { name: "Submit Assessment" }).click();
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible();

    const detailRes = await page.request.get(
      `${MAIN_BASE_URL}/api/reviewer/sessions/${sessionId}`,
      {
        headers: {
          Authorization: basicAuthHeader(E2E_REVIEWER_PASSWORD),
        },
      }
    );
    expect(detailRes.status()).toBe(200);
    const detail = await detailRes.json();
    expect(detail.summary.blurCount).toBe(0);
    expect(detail.violationProofs).toHaveLength(0);
  });

  test("UC-05: Double submit returns 409 and post-submit reload/back never reopen editor", async ({
    page,
  }) => {
    const email = uniqueEmail("double");

    await page.goto(MAIN_BASE_URL);
    await page.getByLabel("Full Name").fill("Double Submit Candidate");
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Start Assessment" }).click();

    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();

    const token = await page.evaluate(() => {
      const active = JSON.parse(
        window.localStorage.getItem("proctor:activeSession") || "{}"
      );
      return active.token;
    });
    expect(token).toBeTruthy();

    await page.getByRole("button", { name: "Submit Assessment" }).click();
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible();

    // Second submit attempt via API returns 409 Conflict.
    const secondRes = await page.request.post(
      `${MAIN_BASE_URL}/api/sessions/submit`,
      {
        headers: { Authorization: `Bearer ${token}` },
        data: { code: "overwrite attempt" },
      }
    );
    expect(secondRes.status()).toBe(409);

    // Reload and back navigation never reopen the editor.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible();
    await expect(page.getByLabel("JavaScript code editor")).toHaveCount(0);

    await page.goto(MAIN_BASE_URL);
    await page.goBack();
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible();
    await expect(page.getByLabel("JavaScript code editor")).toHaveCount(0);
  });

  test("UC-04: Hard expiration auto-submits when countdown reaches 00:00", async ({
    page,
  }) => {
    const email = uniqueEmail("expire");

    await page.goto(SHORT_BASE_URL);
    await page.getByLabel("Full Name").fill("Expiry Candidate");
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();

    const startRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/sessions/start") && res.status() === 201
    );
    await page.getByRole("button", { name: "Start Assessment" }).click();
    const { sessionId } = await (await startRespPromise).json();

    await expect(page).toHaveURL(`${SHORT_BASE_URL}/assessment`);
    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();
    await editor.fill("// auto submitted code");

    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible({ timeout: 20_000 });

    const detailRes = await page.request.get(
      `${SHORT_BASE_URL}/api/reviewer/sessions/${sessionId}`,
      {
        headers: {
          Authorization: basicAuthHeader(E2E_REVIEWER_PASSWORD),
        },
      }
    );
    expect(detailRes.status()).toBe(200);
    const detail = await detailRes.json();
    expect(detail.session.status).toBe("Submitted");
    expect(detail.session.code).toBe("// auto submitted code");
  });

  test("UC-04: Offline at 00:00 locks editor, shows retry alert, and recovers when back online", async ({
    page,
    context,
  }) => {
    const email = uniqueEmail("offline");

    await page.goto(SHORT_BASE_URL);
    await page.getByLabel("Full Name").fill("Offline Candidate");
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();

    const startRespPromise = page.waitForResponse(
      (res) =>
        res.url().includes("/api/sessions/start") && res.status() === 201
    );
    await page.getByRole("button", { name: "Start Assessment" }).click();
    const { sessionId } = await (await startRespPromise).json();

    await expect(page).toHaveURL(`${SHORT_BASE_URL}/assessment`);
    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();
    await editor.fill("// offline final solution");

    // Go offline before the 6s deadline expires.
    await context.setOffline(true);

    // Editor locks immediately at 00:00 and retry alert appears.
    await expect(editor).toBeDisabled({ timeout: 15_000 });
    await expect(
      page.getByRole("button", { name: /Submitting|Submission Locked/ })
    ).toBeDisabled();
    await expect(
      page.getByRole("alert").filter({ hasText: "cached locally" })
    ).toBeVisible({
      timeout: 15_000,
    });

    // Recover connectivity -> automatic online retry completes submission.
    await context.setOffline(false);
    await expect(
      page.getByRole("heading", { name: "TestX Assessment Submitted" })
    ).toBeVisible({ timeout: 20_000 });

    const detailRes = await page.request.get(
      `${SHORT_BASE_URL}/api/reviewer/sessions/${sessionId}`,
      {
        headers: {
          Authorization: basicAuthHeader(E2E_REVIEWER_PASSWORD),
        },
      }
    );
    expect(detailRes.status()).toBe(200);
    const detail = await detailRes.json();
    expect(detail.session.status).toBe("Submitted");
    expect(detail.session.code).toBe("// offline final solution");
  });

  test("UC-02, UC-06: External display and hot-plugged device trigger silent violation flag and camera proof for reviewer", async ({
    browser,
  }) => {
    const email = uniqueEmail("extdev");
    const extCtx = await browser.newContext({
      permissions: ["camera", "microphone"],
    });
    const page = await extCtx.newPage();

    try {
      await page.addInitScript(() => {
        Object.defineProperty(window.screen, "isExtended", {
          configurable: true,
          get: () => true,
        });

        let extraDevices = [];
        const md = navigator.mediaDevices;
        if (md && typeof md.enumerateDevices === "function") {
          const origEnumerate = md.enumerateDevices.bind(md);
          md.enumerateDevices = async () => {
            const base = await origEnumerate();
            return [...base, ...extraDevices];
          };
          window.__addFakeExternalDevice = () => {
            extraDevices = [
              {
                deviceId: "usb-ext-mic-99",
                groupId: "ext-grp",
                kind: "audioinput",
                label: "AirPods Pro (Bluetooth)",
              },
            ];
            md.dispatchEvent(new Event("devicechange"));
          };
        }
      });

      await page.goto(MAIN_BASE_URL);
      await page.getByLabel("Full Name").fill("External Device Candidate");
      await page.getByLabel("Email Address").fill(email);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Start Assessment" }).click();

      await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
      await expect(page.getByText("Mic", { exact: true })).toBeVisible();

      await page.evaluate(() => window.__addFakeExternalDevice?.());

      await expect(page.getByAltText(/snapshot|proof/i)).toHaveCount(0);
      await expect(
        page.getByText("External device or display detected")
      ).toHaveCount(0);

      await page.getByRole("button", { name: "Submit Assessment" }).click();
      await expect(
        page.getByRole("heading", { name: "TestX Assessment Submitted" })
      ).toBeVisible();

      const reviewerCtx = await browser.newContext({
        httpCredentials: {
          username: "reviewer",
          password: E2E_REVIEWER_PASSWORD,
        },
      });
      const reviewerPage = await reviewerCtx.newPage();
      try {
        await reviewerPage.goto(`${MAIN_BASE_URL}/reviewer`);
        const row = reviewerPage.locator("tr", { hasText: email });
        await expect(row).toBeVisible();
        await expect(row).toContainText("Devices: 2");
        await expect(row).toContainText("Proof Pics: 2");
        await expect(row).toContainText("External device or display detected");

        await row.getByRole("link", { name: "View Audit" }).click();
        await expect(
          reviewerPage.getByText("External Display Detected")
        ).toBeVisible();
        await expect(
          reviewerPage.getByText("External Device Connected")
        ).toBeVisible();
        const proofRegion = reviewerPage.getByRole("region", {
          name: "Violation camera proof",
        });
        await expect(proofRegion).toContainText("2 photos captured");
        await expect(
          proofRegion.getByText("External Device / Display").first()
        ).toBeVisible();
      } finally {
        await reviewerCtx.close();
      }
    } finally {
      await extCtx.close();
    }
  });

  test("UC-02, UC-06: Camera bright-screen phone detection triggers silent flag and proof photo for reviewer", async ({
    browser,
  }) => {
    const email = uniqueEmail("phonecam");
    const camCtx = await browser.newContext({
      permissions: ["camera", "microphone"],
    });
    const page = await camCtx.newPage();

    try {
      await page.addInitScript(() => {
        const fakeCam = document.createElement("canvas");
        fakeCam.width = 320;
        fakeCam.height = 240;
        const ctx = fakeCam.getContext("2d");
        window.__phoneShown = false;

        const paint = () => {
          ctx.fillStyle = "#4b5563";
          ctx.fillRect(0, 0, 320, 240);
          if (window.__phoneShown) {
            // Bright white rectangular smartphone screen held in center of view
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(95, 50, 120, 145);
          }
          requestAnimationFrame(paint);
        };
        paint();

        const md = navigator.mediaDevices;
        if (md && typeof md.getUserMedia === "function") {
          md.getUserMedia = async () => fakeCam.captureStream(15);
        }
      });

      await page.goto(MAIN_BASE_URL);
      await page.getByLabel("Full Name").fill("Phone Camera Candidate");
      await page.getByLabel("Email Address").fill(email);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Start Assessment" }).click();

      await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
      // Wait for countdown to tick past warm-up + baseline capture (15:00 -> 14:57).
      await expect(page.getByRole("timer")).toHaveText("14:57");

      // Raise bright phone screen onto the live camera stream and wait for silent telemetry flush.
      const eventFlushPromise = page.waitForResponse(async (res) => {
        if (!res.url().includes("/api/sessions/events") || res.status() !== 200) {
          return false;
        }
        const postBody = res.request().postData() || "";
        return postBody.includes("phone_screen_glare");
      });

      await page.evaluate(() => {
        window.__phoneShown = true;
      });
      await eventFlushPromise;

      await page.getByRole("button", { name: "Submit Assessment" }).click();
      await expect(
        page.getByRole("heading", { name: "TestX Assessment Submitted" })
      ).toBeVisible();

      const reviewerCtx = await browser.newContext({
        httpCredentials: {
          username: "reviewer",
          password: E2E_REVIEWER_PASSWORD,
        },
      });
      const reviewerPage = await reviewerCtx.newPage();
      try {
        await reviewerPage.goto(`${MAIN_BASE_URL}/reviewer`);
        const row = reviewerPage.locator("tr", { hasText: email });
        await expect(row).toBeVisible();
        await expect(row).toContainText("Devices: 1");
        await expect(row).toContainText("Mobile Phones: 1");
        await expect(row).toContainText("Mobile phone detected");
        await expect(row).toContainText("Proof Pics: 1");
        await expect(row.locator("img").first()).toBeVisible();

        await row.getByRole("link", { name: "View Audit" }).click();
        await expect(
          reviewerPage.getByText("External Screen / Phone Detected")
        ).toBeVisible();
        const proofRegion = reviewerPage.getByRole("region", {
          name: "Violation camera proof",
        });
        await expect(proofRegion).toContainText("1 photo captured");
        await expect(
          proofRegion.getByText("Mobile Phone Detected").first()
        ).toBeVisible();
        const loaded = await proofRegion
          .locator("img")
          .first()
          .evaluate((img) => img.complete && img.naturalWidth > 0);
        expect(loaded).toBe(true);
      } finally {
        await reviewerCtx.close();
      }
    } finally {
      await camCtx.close();
    }
  });

  test("UC-02, UC-06: Camera dark-mode mobile phone detection triggers mobile_phone_detected flag and proof photo", async ({
    browser,
  }) => {
    const email = uniqueEmail("darkphone");
    const camCtx = await browser.newContext({
      permissions: ["camera", "microphone"],
    });
    const page = await camCtx.newPage();

    try {
      await page.addInitScript(() => {
        const fakeCam = document.createElement("canvas");
        fakeCam.width = 320;
        fakeCam.height = 240;
        const ctx = fakeCam.getContext("2d");
        window.__darkPhoneShown = false;

        const paint = () => {
          // Neutral bright indoor room baseline (#94a3b8)
          ctx.fillStyle = "#94a3b8";
          ctx.fillRect(0, 0, 320, 240);
          if (window.__darkPhoneShown) {
            // Matte dark smartphone chassis + dark-mode screen (no bright glare!)
            ctx.fillStyle = "#090d16";
            ctx.fillRect(110, 45, 90, 150);
            ctx.fillStyle = "#1e293b";
            ctx.fillRect(116, 55, 78, 130);
          }
          requestAnimationFrame(paint);
        };
        paint();

        const md = navigator.mediaDevices;
        if (md && typeof md.getUserMedia === "function") {
          md.getUserMedia = async () => fakeCam.captureStream(15);
        }
      });

      await page.goto(MAIN_BASE_URL);
      await page.getByLabel("Full Name").fill("Dark Phone Candidate");
      await page.getByLabel("Email Address").fill(email);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "Start Assessment" }).click();

      await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
      await expect(page.getByRole("timer")).toHaveText("14:58");

      const eventFlushPromise = page.waitForResponse(async (res) => {
        if (!res.url().includes("/api/sessions/events") || res.status() !== 200) {
          return false;
        }
        const postBody = res.request().postData() || "";
        return postBody.includes("mobile_phone_detected");
      });

      await page.evaluate(() => {
        window.__darkPhoneShown = true;
      });
      await eventFlushPromise;

      await page.getByRole("button", { name: "Submit Assessment" }).click();
      await expect(
        page.getByRole("heading", { name: "TestX Assessment Submitted" })
      ).toBeVisible();

      const reviewerCtx = await browser.newContext({
        httpCredentials: {
          username: "reviewer",
          password: E2E_REVIEWER_PASSWORD,
        },
      });
      const reviewerPage = await reviewerCtx.newPage();
      try {
        await reviewerPage.goto(`${MAIN_BASE_URL}/reviewer`);
        const row = reviewerPage.locator("tr", { hasText: email });
        await expect(row).toBeVisible();
        await expect(row).toContainText("Mobile Phones: 1");
        await expect(row).toContainText("Mobile phone detected");
        await expect(row).toContainText("Proof Pics: 1");

        await row.getByRole("link", { name: "View Audit" }).click();
        await expect(
          reviewerPage.getByText("Mobile Phone Detected").first()
        ).toBeVisible();
      } finally {
        await reviewerCtx.close();
      }
    } finally {
      await camCtx.close();
    }
  });

  test("UC-01: Random question pool assigns varied problems across starts and preserves problem on reload", async ({
    page,
  }) => {
    const pickedIds = new Set();
    for (let i = 0; i < 6; i++) {
      const startRes = await page.request.post(`${MAIN_BASE_URL}/api/sessions/start`, {
        data: {
          name: `Pool Candidate ${i}`,
          email: uniqueEmail(`pool-${i}`),
          consent: true,
        },
      });
      expect(startRes.status()).toBe(201);
      const started = await startRes.json();
      pickedIds.add(started.questionId);
      if (pickedIds.size >= 2) {
        break;
      }
    }
    expect(pickedIds.size).toBeGreaterThanOrEqual(2);

    // Reloading workspace preserves the exact randomly assigned question.
    const email = uniqueEmail("persist-q");
    await page.goto(MAIN_BASE_URL);
    await page.getByLabel("Full Name").fill("Persist Question");
    await page.getByLabel("Email Address").fill(email);
    await page.getByRole("checkbox").check();

    const respPromise = page.waitForResponse(
      (res) => res.url().includes("/api/sessions/start") && res.status() === 201
    );
    await page.getByRole("button", { name: "Start Assessment" }).click();
    const { questionData } = await (await respPromise).json();

    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    await expect(
      page.getByRole("heading", { name: questionData.title })
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { name: questionData.title })
    ).toBeVisible();
  });

  test("UC-02: Local MediaPipe face and mobile ML models and WASM runtime serve cleanly on workspace", async ({
    browser,
  }) => {
    const mlCtx = await browser.newContext({
      permissions: ["camera", "microphone"],
    });
    const page = await mlCtx.newPage();
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      const [wasmRes, faceRes, objRes] = await Promise.all([
        page.request.get(`${MAIN_BASE_URL}/mediapipe/wasm/vision_wasm_internal.wasm`),
        page.request.get(`${MAIN_BASE_URL}/models/blaze_face_short_range.tflite`),
        page.request.get(`${MAIN_BASE_URL}/models/efficientdet_lite0.tflite`),
      ]);
      expect(wasmRes.status()).toBe(200);
      expect(faceRes.status()).toBe(200);
      expect(objRes.status()).toBe(200);

      await page.goto(MAIN_BASE_URL);
      await page.getByLabel("Full Name").fill("ML Model Candidate");
      await page.getByLabel("Email Address").fill(uniqueEmail("mlcheck"));
      await page.getByRole("checkbox").check();

      const modelLoadPromise = Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/models/blaze_face_short_range.tflite") &&
            res.status() === 200
        ),
        page.waitForResponse(
          (res) =>
            res.url().includes("/models/efficientdet_lite0.tflite") &&
            res.status() === 200
        ),
      ]);

      await page.getByRole("button", { name: "Start Assessment" }).click();
      await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
      await modelLoadPromise;
      await expect(page.getByText("Monitoring active")).toBeVisible();
      expect(pageErrors).toEqual([]);
    } finally {
      await mlCtx.close();
    }
  });
});
