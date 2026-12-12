import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/lib/db/index.js";
import {
  listReviewerSessions,
  recordCandidateEvents,
  setReviewerSessionScore,
  startCandidateSession,
  submitCandidateAssessment,
} from "@/lib/services/sessions.js";
import { config as proxyConfig, proxy } from "@/proxy.js";

const tempDirs = [];

function basicHeader(password, username = "reviewer") {
  return (
    "Basic " +
    Buffer.from(`${username}:${password}`, "utf8").toString("base64")
  );
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "proctor-proxy-test-"));
  tempDirs.push(dir);
  process.env.DATABASE_PATH = path.join(dir, "proxy-test.db");
  process.env.ASSESSMENT_DURATION_SECONDS = "900";
});

afterEach(() => {
  closeDb();
  delete process.env.DATABASE_PATH;
  delete process.env.REVIEWER_PASSWORD;
  delete process.env.ASSESSMENT_DURATION_SECONDS;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Reviewer proxy authentication and roster", () => {
  it("UC-06: proxy protects /reviewer/:path* and /api/reviewer/:path* and denies when REVIEWER_PASSWORD is unset", async () => {
    expect(proxyConfig.matcher).toEqual([
      "/reviewer/:path*",
      "/api/reviewer/:path*",
    ]);

    delete process.env.REVIEWER_PASSWORD;
    const unsetPageRes = proxy(
      new NextRequest("http://localhost:3000/reviewer", {
        headers: { authorization: basicHeader("anything") },
      })
    );
    expect(unsetPageRes.status).toBe(401);
    expect(unsetPageRes.headers.get("www-authenticate")).toContain("Basic");

    const unsetApiRes = proxy(
      new NextRequest("http://localhost:3000/api/reviewer/sessions", {
        headers: { authorization: basicHeader("anything") },
      })
    );
    expect(unsetApiRes.status).toBe(401);
    const apiJson = await unsetApiRes.json();
    expect(apiJson.error.code).toBe("UNAUTHORIZED");

    process.env.REVIEWER_PASSWORD = "strong-reviewer-secret";

    const wrongRes = proxy(
      new NextRequest("http://localhost:3000/reviewer/sessions/123", {
        headers: { authorization: basicHeader("wrong") },
      })
    );
    expect(wrongRes.status).toBe(401);

    const okPageRes = proxy(
      new NextRequest("http://localhost:3000/reviewer", {
        headers: { authorization: basicHeader("strong-reviewer-secret") },
      })
    );
    expect(okPageRes.status).toBe(200);
    expect(okPageRes.headers.get("x-middleware-next")).toBe("1");

    const okApiRes = proxy(
      new NextRequest("http://localhost:3000/api/reviewer/sessions/123", {
        headers: { authorization: basicHeader("strong-reviewer-secret") },
      })
    );
    expect(okApiRes.status).toBe(200);
  });

  it("UC-06: roster lists In-Progress, Submitted, and Expired sessions with scores and flagged counts", () => {
    const t0 = 1_700_000_000_000;

    const s1 = startCandidateSession(
      { name: "Active User", email: "active@example.com", consent: true },
      t0
    ).data;
    recordCandidateEvents(
      s1.token,
      {
        events: [
          {
            clientEventId: "e1",
            seq: 1,
            type: "integrity_blur",
            clientTs: t0 + 1000,
            payload: { source: "blur" },
          },
        ],
      },
      t0 + 1500
    );

    const s2 = startCandidateSession(
      { name: "Submitted User", email: "submitted@example.com", consent: true },
      t0 + 1000
    ).data;
    submitCandidateAssessment(
      s2.token,
      { code: "return null;" },
      t0 + 5000
    );
    setReviewerSessionScore(s2.sessionId, { score: 88 });

    const s3 = startCandidateSession(
      { name: "Expired User", email: "expired@example.com", consent: true },
      t0 - 1_000_000
    ).data;

    const roster = listReviewerSessions(t0 + 20_000);
    const byId = new Map(roster.map((item) => [item.id, item]));

    expect(byId.get(s1.sessionId)).toMatchObject({
      status: "In-Progress",
      score: null,
      flaggedCount: 1,
    });
    expect(byId.get(s2.sessionId)).toMatchObject({
      status: "Submitted",
      score: 88,
      flaggedCount: 0,
    });
    expect(byId.get(s3.sessionId)).toMatchObject({
      status: "Expired",
      score: null,
      flaggedCount: 0,
    });
  });
});
