import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "@/lib/db/index.js";
import { POST as startRoute } from "@/app/api/sessions/start/route.js";
import { GET as meRoute } from "@/app/api/sessions/me/route.js";
import { POST as eventsRoute } from "@/app/api/sessions/events/route.js";
import { POST as submitRoute } from "@/app/api/sessions/submit/route.js";
import { GET as reviewerSessionsRoute } from "@/app/api/reviewer/sessions/route.js";
import { GET as reviewerSessionDetailRoute } from "@/app/api/reviewer/sessions/[id]/route.js";
import { GET as reviewerSessionLogRoute } from "@/app/api/reviewer/sessions/[id]/log/route.js";
import { PATCH as reviewerScoreRoute } from "@/app/api/reviewer/sessions/[id]/score/route.js";

const VALID_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

const BASE_TIME = 1_700_000_000_000;
const tempDirs = [];

function basicAuthHeader(password, username = "reviewer") {
  return (
    "Basic " +
    Buffer.from(`${username}:${password}`, "utf8").toString("base64")
  );
}

function makeJsonRequest(url, method, body, headers = {}) {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proctor-api-test-"));
  tempDirs.push(dir);
  process.env.DATABASE_PATH = path.join(dir, "integration.db");
  process.env.REVIEWER_PASSWORD = "test-reviewer-password";
  process.env.ASSESSMENT_DURATION_SECONDS = "900";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  vi.useRealTimers();
  closeDb();
  delete process.env.DATABASE_PATH;
  delete process.env.REVIEWER_PASSWORD;
  delete process.env.ASSESSMENT_DURATION_SECONDS;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("API Route Integration Tests", () => {
  it("UC-01: starts a session, rejects invalid onboarding and duplicate emails, and restores via /me", async () => {
    const badRes = await startRoute(
      makeJsonRequest("http://localhost/api/sessions/start", "POST", {
        name: "   ",
        email: "invalid",
        consent: false,
      })
    );
    expect(badRes.status).toBe(400);
    const badJson = await badRes.json();
    expect(badJson.error.code).toBe("VALIDATION_ERROR");

    const startRes = await startRoute(
      makeJsonRequest("http://localhost/api/sessions/start", "POST", {
        name: "Ada Lovelace",
        email: "Ada@Example.com",
        consent: true,
      })
    );
    expect(startRes.status).toBe(201);
    const started = await startRes.json();
    expect(started.sessionId).toBeTruthy();
    expect(started.token).toBeTruthy();
    expect(started.questionId).toBeTruthy();
    expect(started.questionData?.testCases?.length).toBeGreaterThanOrEqual(5);
    expect(started.serverNow).toBe(BASE_TIME);
    expect(started.expiresAt).toBe(BASE_TIME + 900_000);

    // Duplicate email (case-insensitive) must return 409.
    const dupRes = await startRoute(
      makeJsonRequest("http://localhost/api/sessions/start", "POST", {
        name: "Ada Again",
        email: "ada@example.com",
        consent: true,
      })
    );
    expect(dupRes.status).toBe(409);

    // Unauthorized /me returns 401.
    const unauthMe = await meRoute(
      new Request("http://localhost/api/sessions/me")
    );
    expect(unauthMe.status).toBe(401);

    // Authorized /me returns session state using current controlled clock.
    vi.setSystemTime(BASE_TIME + 30_000);
    const meRes = await meRoute(
      new Request("http://localhost/api/sessions/me", {
        headers: { Authorization: `Bearer ${started.token}` },
      })
    );
    expect(meRes.status).toBe(200);
    const meJson = await meRes.json();
    expect(meJson).toMatchObject({
      sessionId: started.sessionId,
      email: "ada@example.com",
      startedAt: BASE_TIME,
      expiresAt: BASE_TIME + 900_000,
      serverNow: BASE_TIME + 30_000,
      status: "In-Progress",
      submittedAt: null,
    });
  });

  it("UC-02 & UC-03: stores valid telemetry events, isolates tampered items, deduplicates, and rejects >64KB with 413", async () => {
    const startRes = await startRoute(
      makeJsonRequest("http://localhost/api/sessions/start", "POST", {
        name: "Grace Hopper",
        email: "grace@example.com",
        consent: true,
      })
    );
    const { token, sessionId } = await startRes.json();

    vi.setSystemTime(BASE_TIME + 5_000);
    const mixedRes = await eventsRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/events",
        "POST",
        {
          events: [
            {
              clientEventId: "e-1",
              seq: 1,
              type: "integrity_blur",
              clientTs: BASE_TIME + 1_000,
              payload: { source: "visibility" },
            },
            {
              clientEventId: "e-bad-snapshot",
              seq: 2,
              type: "snapshot",
              clientTs: BASE_TIME + 2_000,
              payload: { dataUrl: "data:text/html,<script>alert(1)</script>" },
            },
            {
              clientEventId: "e-bad-paste",
              seq: 3,
              type: "clipboard_paste",
              clientTs: BASE_TIME + 3_000,
              payload: { length: -10, source: "paste" },
            },
            {
              clientEventId: "e-4",
              seq: 4,
              type: "clipboard_paste",
              clientTs: BASE_TIME + 4_000,
              payload: { length: 140, source: "drop" },
            },
            {
              clientEventId: "e-5",
              seq: 5,
              type: "snapshot",
              clientTs: BASE_TIME + 4_500,
              payload: { dataUrl: VALID_JPEG },
            },
          ],
        },
        { Authorization: `Bearer ${token}` }
      )
    );

    expect(mixedRes.status).toBe(200);
    const mixedBody = await mixedRes.json();
    expect(mixedBody.accepted).toEqual(["e-1", "e-4", "e-5"]);
    expect(mixedBody.rejected).toHaveLength(2);
    expect(mixedBody.rejected.map((r) => r.clientEventId)).toEqual([
      "e-bad-snapshot",
      "e-bad-paste",
    ]);

    // Resending e-1 should succeed idempotently without duplicating rows.
    const dupRes = await eventsRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/events",
        "POST",
        {
          events: [
            {
              clientEventId: "e-1",
              seq: 1,
              type: "integrity_blur",
              clientTs: BASE_TIME + 1_000,
              payload: { source: "visibility" },
            },
          ],
        },
        { Authorization: `Bearer ${token}` }
      )
    );
    expect(dupRes.status).toBe(200);
    expect((await dupRes.json()).accepted).toEqual(["e-1"]);

    // Oversized body > 64KB must return 413.
    const hugeBody = JSON.stringify({
      events: [
        {
          clientEventId: "e-huge",
          seq: 6,
          type: "snapshot",
          clientTs: BASE_TIME + 5_000,
          payload: { dataUrl: "data:image/jpeg;base64," + "A".repeat(70_000) },
        },
      ],
    });
    const hugeRes = await eventsRoute(
      makeJsonRequest("http://localhost/api/sessions/events", "POST", hugeBody, {
        Authorization: `Bearer ${token}`,
      })
    );
    expect(hugeRes.status).toBe(413);

    // Check DB only stored the 3 valid events.
    const db = getDb();
    const rows = db
      .prepare("SELECT client_event_id FROM events WHERE session_id = ?")
      .all(sessionId);
    expect(rows).toHaveLength(3);
  });

  it("UC-04 & UC-05: handles within-grace submit, late submit after grace, double submit 409, and rejects post-submit events", async () => {
    // Session 1: submitted exactly at expiry + 10s grace (not late).
    const s1 = await (
      await startRoute(
        makeJsonRequest("http://localhost/api/sessions/start", "POST", {
          name: "Grace Boundary",
          email: "grace-boundary@example.com",
          consent: true,
        })
      )
    ).json();

    vi.setSystemTime(s1.expiresAt + 10_000);
    const graceSubmit = await submitRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/submit",
        "POST",
        { code: "function firstUniqueChar(s) { return null; }" },
        { Authorization: `Bearer ${s1.token}` }
      )
    );
    expect(graceSubmit.status).toBe(200);
    expect(await graceSubmit.json()).toMatchObject({
      sessionId: s1.sessionId,
      late: false,
      status: "Submitted",
    });

    // Second submit returns 409 and changes nothing.
    vi.setSystemTime(s1.expiresAt + 20_000);
    const secondSubmit = await submitRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/submit",
        "POST",
        { code: "tampered code" },
        { Authorization: `Bearer ${s1.token}` }
      )
    );
    expect(secondSubmit.status).toBe(409);

    // Telemetry events after submit return 409.
    const lateEvent = await eventsRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/events",
        "POST",
        {
          events: [
            {
              clientEventId: "after-submit",
              seq: 1,
              type: "integrity_blur",
              clientTs: BASE_TIME + 1000,
              payload: { source: "window" },
            },
          ],
        },
        { Authorization: `Bearer ${s1.token}` }
      )
    );
    expect(lateEvent.status).toBe(409);

    // Session 2: submitted 1ms past grace -> accepted and flagged late.
    vi.setSystemTime(BASE_TIME);
    const s2 = await (
      await startRoute(
        makeJsonRequest("http://localhost/api/sessions/start", "POST", {
          name: "Late Candidate",
          email: "late@example.com",
          consent: true,
        })
      )
    ).json();

    vi.setSystemTime(s2.expiresAt + 10_001);
    const lateSubmit = await submitRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/submit",
        "POST",
        { code: "function firstUniqueChar(s) { return s[0] ?? null; }" },
        { Authorization: `Bearer ${s2.token}` }
      )
    );
    expect(lateSubmit.status).toBe(200);
    expect(await lateSubmit.json()).toMatchObject({
      sessionId: s2.sessionId,
      late: true,
      status: "Submitted",
    });
  });

  it("UC-06: enforces reviewer auth, handles corrupt stored telemetry & missing IDs, and updates score", async () => {
    const startRes = await startRoute(
      makeJsonRequest("http://localhost/api/sessions/start", "POST", {
        name: "Audit Candidate",
        email: "audit@example.com",
        consent: true,
      })
    );
    const { sessionId, token } = await startRes.json();

    await submitRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/submit",
        "POST",
        { code: "function firstUniqueChar(s) { return null; }" },
        { Authorization: `Bearer ${token}` }
      )
    );

    // Insert corrupt & gapped events directly into SQLite to simulate corrupted data.
    const db = getDb();
    db.prepare(
      `INSERT INTO events (session_id, client_event_id, seq, type, client_ts, received_at, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(sessionId, "c1", 1, "integrity_blur", BASE_TIME + 2000, BASE_TIME + 2500, "{}");
    db.prepare(
      `INSERT INTO events (session_id, client_event_id, seq, type, client_ts, received_at, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(sessionId, "c3", 3, "clipboard_paste", BASE_TIME + 4000, BASE_TIME + 4500, "{bad-json");

    // Unset REVIEWER_PASSWORD denies access.
    const savedPass = process.env.REVIEWER_PASSWORD;
    delete process.env.REVIEWER_PASSWORD;
    const unsetRes = await reviewerSessionsRoute(
      new Request("http://localhost/api/reviewer/sessions", {
        headers: { Authorization: basicAuthHeader(savedPass) },
      })
    );
    expect(unsetRes.status).toBe(401);

    process.env.REVIEWER_PASSWORD = savedPass;

    // Missing or wrong password returns 401 with WWW-Authenticate.
    const wrongAuth = await reviewerSessionsRoute(
      new Request("http://localhost/api/reviewer/sessions", {
        headers: { Authorization: basicAuthHeader("wrong") },
      })
    );
    expect(wrongAuth.status).toBe(401);
    expect(wrongAuth.headers.get("www-authenticate")).toContain("Basic");

    // Valid auth lists sessions.
    const rosterRes = await reviewerSessionsRoute(
      new Request("http://localhost/api/reviewer/sessions", {
        headers: { Authorization: basicAuthHeader(savedPass) },
      })
    );
    expect(rosterRes.status).toBe(200);
    const roster = await rosterRes.json();
    expect(roster.sessions).toHaveLength(1);
    expect(roster.sessions[0]).toMatchObject({
      id: sessionId,
      status: "Submitted",
      score: null,
      flaggedCount: 1,
    });

    // Malformed / unknown session IDs return 404, never 500.
    const badIdRes = await reviewerSessionDetailRoute(
      new Request("http://localhost/api/reviewer/sessions/not-a-uuid", {
        headers: { Authorization: basicAuthHeader(savedPass) },
      }),
      { params: Promise.resolve({ id: "not-a-uuid" }) }
    );
    expect(badIdRes.status).toBe(404);

    // Session detail handles corrupt JSON, seq gap, and unclosed blur cleanly.
    const detailRes = await reviewerSessionDetailRoute(
      new Request(`http://localhost/api/reviewer/sessions/${sessionId}`, {
        headers: { Authorization: basicAuthHeader(savedPass) },
      }),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.timeline.map((item) => item.kind)).toEqual([
      "event",
      "missing",
      "unreadable",
    ]);
    expect(detail.timeline[0].noReturnRecorded).toBe(true);

    // Score update validation & persistence.
    const badScore = await reviewerScoreRoute(
      makeJsonRequest(
        `http://localhost/api/reviewer/sessions/${sessionId}/score`,
        "PATCH",
        { score: 105 },
        { Authorization: basicAuthHeader(savedPass) }
      ),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(badScore.status).toBe(400);

    const okScore = await reviewerScoreRoute(
      makeJsonRequest(
        `http://localhost/api/reviewer/sessions/${sessionId}/score`,
        "PATCH",
        { score: 92 },
        { Authorization: basicAuthHeader(savedPass) }
      ),
      { params: Promise.resolve({ id: sessionId }) }
    );
    expect(okScore.status).toBe(200);
    expect(await okScore.json()).toEqual({ id: sessionId, score: 92 });
  });

  it("UC-02, UC-03 & UC-06: stores copy/background_noise telemetry and keeps isolated per-session JSONL logs", async () => {
    const s1 = await (
      await startRoute(
        makeJsonRequest("http://localhost/api/sessions/start", "POST", {
          name: "Session One",
          email: "one@example.com",
          consent: true,
        })
      )
    ).json();

    const s2 = await (
      await startRoute(
        makeJsonRequest("http://localhost/api/sessions/start", "POST", {
          name: "Session Two",
          email: "two@example.com",
          consent: true,
        })
      )
    ).json();

    await eventsRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/events",
        "POST",
        {
          events: [
            {
              clientEventId: "s1-copy",
              seq: 1,
              type: "clipboard_copy",
              clientTs: BASE_TIME + 1000,
              payload: { source: "copy", length: 140 },
            },
            {
              clientEventId: "s1-noise",
              seq: 2,
              type: "background_noise",
              clientTs: BASE_TIME + 2000,
              payload: { level: 38, peakDb: -11, durationMs: 1200 },
            },
            {
              clientEventId: "s1-proof",
              seq: 3,
              type: "snapshot",
              clientTs: BASE_TIME + 2000,
              payload: {
                dataUrl: VALID_JPEG,
                source: "webcam",
                violation: true,
                reason: "background_noise",
                detail: "Background noise (38%, peak -11 dBFS)",
              },
            },
            {
              clientEventId: "s1-ext",
              seq: 4,
              type: "external_device",
              clientTs: BASE_TIME + 3000,
              payload: {
                subtype: "external_display",
                label: "External Display Detected",
                detail: "Multiple or extended monitor active",
                deviceKind: "display",
              },
            },
          ],
        },
        { Authorization: `Bearer ${s1.token}` }
      )
    );

    // Reviewer detail includes extracted violationProofs and externalDeviceCount.
    const detailS1 = await (
      await reviewerSessionDetailRoute(
        new Request(`http://localhost/api/reviewer/sessions/${s1.sessionId}`, {
          headers: {
            Authorization: basicAuthHeader(process.env.REVIEWER_PASSWORD),
          },
        }),
        { params: Promise.resolve({ id: s1.sessionId }) }
      )
    ).json();
    expect(detailS1.summary.violationProofCount).toBe(1);
    expect(detailS1.summary.externalDeviceCount).toBe(1);
    expect(detailS1.summary.flags.map((f) => f.code)).toContain("EXTERNAL_DEVICE");
    expect(detailS1.violationProofs).toHaveLength(1);
    expect(detailS1.violationProofs[0]).toMatchObject({
      reason: "background_noise",
      label: "Background Noise Detected",
      source: "webcam",
      dataUrl: VALID_JPEG,
    });

    // Unauthenticated log download returns 401; malformed ID returns 404.
    const unauthLog = await reviewerSessionLogRoute(
      new Request(`http://localhost/api/reviewer/sessions/${s1.sessionId}/log`),
      { params: Promise.resolve({ id: s1.sessionId }) }
    );
    expect(unauthLog.status).toBe(401);

    const log1Res = await reviewerSessionLogRoute(
      new Request(`http://localhost/api/reviewer/sessions/${s1.sessionId}/log`, {
        headers: {
          Authorization: basicAuthHeader(process.env.REVIEWER_PASSWORD),
        },
      }),
      { params: Promise.resolve({ id: s1.sessionId }) }
    );
    expect(log1Res.status).toBe(200);
    const log1Text = await log1Res.text();
    expect(log1Text).toContain("s1-copy");
    expect(log1Text).toContain("s1-noise");
    expect(log1Text).not.toContain(s2.sessionId);

    const log2Res = await reviewerSessionLogRoute(
      new Request(`http://localhost/api/reviewer/sessions/${s2.sessionId}/log`, {
        headers: {
          Authorization: basicAuthHeader(process.env.REVIEWER_PASSWORD),
        },
      }),
      { params: Promise.resolve({ id: s2.sessionId }) }
    );
    expect(log2Res.status).toBe(200);
    const log2Text = await log2Res.text();
    expect(log2Text).toContain(s2.sessionId);
    expect(log2Text).not.toContain("s1-copy");
    expect(log2Text).not.toContain(s1.sessionId);

    // Submitting with testSummary persists verified test results for reviewer detail.
    const subRes = await submitRoute(
      makeJsonRequest(
        "http://localhost/api/sessions/submit",
        "POST",
        {
          code: "function solved() { return true; }",
          testSummary: {
            passedCount: 5,
            totalCount: 5,
            verdict: "Accepted",
            runtimeMs: 4,
          },
        },
        { Authorization: `Bearer ${s1.token}` }
      )
    );
    expect(subRes.status).toBe(200);

    const detailAfterSub = await (
      await reviewerSessionDetailRoute(
        new Request(`http://localhost/api/reviewer/sessions/${s1.sessionId}`, {
          headers: {
            Authorization: basicAuthHeader(process.env.REVIEWER_PASSWORD),
          },
        }),
        { params: Promise.resolve({ id: s1.sessionId }) }
      )
    ).json();
    expect(detailAfterSub.session.question.id).toBe(s1.questionId);
    expect(detailAfterSub.session.testSummary).toMatchObject({
      passedCount: 5,
      totalCount: 5,
      verdict: "Accepted",
    });
  });
});
