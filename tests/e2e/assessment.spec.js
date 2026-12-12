import { expect, test } from "@playwright/test";
import {
  E2E_REVIEWER_PASSWORD,
  MAIN_BASE_URL,
  SHORT_BASE_URL,
} from "./constants.cjs";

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
  test("UC-01: Empty, whitespace, or invalid onboarding prevents session start", async ({
    page,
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
    await page.getByRole("button", { name: "Start Assessment" }).click();

    await expect(page).toHaveURL(`${MAIN_BASE_URL}/assessment`);
    await expect(
      page.getByText(
        "Write a JavaScript function firstUniqueChar(s) that returns the first non-repeating character, or null if there is none."
      )
    ).toBeVisible();
    await expect(page.getByText("Monitoring active")).toBeVisible();
    await expect(page.getByText("Mic", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Live webcam monitor")).toHaveCount(0);

    const timer = page.getByRole("timer");
    await expect(timer).toHaveText(/^(15:00|14:5\d)$/);

    const editor = page.getByLabel("JavaScript code editor");
    await expect(editor).toBeEnabled();

    // Test Tab indentation and typing code.
    await editor.fill("function firstUniqueChar(s) {\n");
    await editor.press("Tab");
    await editor.type("return null;\n}");
    await expect(editor).toHaveValue(
      "function firstUniqueChar(s) {\n  return null;\n}"
    );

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

      await row.getByRole("button", { name: "Quick Report" }).click();
      await expect(
        reviewerPage.getByText("Submitted Solution Preview")
      ).toBeVisible();

      await row.getByRole("link", { name: "View Audit" }).click();
      await expect(reviewerPage).toHaveURL(
        new RegExp(`${MAIN_BASE_URL}/reviewer/sessions/[0-9a-f-]+`)
      );

      await expect(reviewerPage.getByText(candidateName)).toBeVisible();
      await expect(
        reviewerPage.getByRole("region", { name: "Submitted code" })
      ).toContainText("firstUniqueChar");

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
});
