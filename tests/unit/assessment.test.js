import { describe, expect, it } from "vitest";
import {
  analyzeSessionTelemetry,
  computeSessionDeadlines,
  countFlaggedEventsBySession,
  deriveSessionStatus,
  formatRelativeOffset,
  getDurationSeconds,
  isPastGrace,
} from "@/lib/services/assessment.js";

describe("Assessment timing, status, and telemetry flags", () => {
  it("UC-04: respects exact expiry and 10-second grace boundaries", () => {
    expect(getDurationSeconds({})).toBe(900);
    expect(getDurationSeconds({ ASSESSMENT_DURATION_SECONDS: "120" })).toBe(120);
    expect(getDurationSeconds({ ASSESSMENT_DURATION_SECONDS: "-5" })).toBe(900);

    const { startedAt, expiresAt } = computeSessionDeadlines(1_000_000, 900);
    expect(startedAt).toBe(1_000_000);
    expect(expiresAt).toBe(1_900_000);

    expect(isPastGrace(expiresAt, expiresAt - 1)).toBe(false);
    expect(isPastGrace(expiresAt, expiresAt)).toBe(false);
    expect(isPastGrace(expiresAt, expiresAt + 10_000)).toBe(false);
    expect(isPastGrace(expiresAt, expiresAt + 10_001)).toBe(true);

    const active = { expires_at: expiresAt, submitted_at: null };
    expect(deriveSessionStatus(active, expiresAt + 10_000)).toBe("In-Progress");
    expect(deriveSessionStatus(active, expiresAt + 10_001)).toBe("Expired");

    const submittedLate = { expires_at: expiresAt, submitted_at: expiresAt + 20_000 };
    expect(deriveSessionStatus(submittedLate, expiresAt + 30_000)).toBe(
      "Submitted"
    );
  });

  it("UC-02 & UC-03: flags >3 tab switches (3 vs 4) and >100 char paste/drop (100 vs 101)", () => {
    const baseSession = {
      id: "s1",
      started_at: 1000,
      late: 0,
    };

    const threeSwitches100Paste = analyzeSessionTelemetry(baseSession, [
      { id: 1, seq: 1, type: "integrity_blur", client_ts: 2000, payload: "{}" },
      { id: 2, seq: 2, type: "integrity_focus", client_ts: 2500, payload: "{}" },
      { id: 3, seq: 3, type: "integrity_blur", client_ts: 3000, payload: "{}" },
      { id: 4, seq: 4, type: "integrity_focus", client_ts: 3500, payload: "{}" },
      { id: 5, seq: 5, type: "integrity_blur", client_ts: 4000, payload: "{}" },
      { id: 6, seq: 6, type: "integrity_focus", client_ts: 4500, payload: "{}" },
      {
        id: 7,
        seq: 7,
        type: "clipboard_paste",
        client_ts: 5000,
        payload: JSON.stringify({ source: "paste", length: 100 }),
      },
    ]);

    expect(threeSwitches100Paste.summary.blurCount).toBe(3);
    expect(threeSwitches100Paste.summary.largePasteCount).toBe(0);
    expect(threeSwitches100Paste.summary.flaggedEventCount).toBe(3);
    expect(threeSwitches100Paste.summary.flags).toEqual([]);

    const fourSwitches101Drop = analyzeSessionTelemetry(
      { ...baseSession, late: 1 },
      [
        { id: 1, seq: 1, type: "integrity_blur", client_ts: 2000, payload: "{}" },
        { id: 2, seq: 2, type: "integrity_focus", client_ts: 2500, payload: "{}" },
        { id: 3, seq: 3, type: "integrity_blur", client_ts: 3000, payload: "{}" },
        { id: 4, seq: 4, type: "integrity_focus", client_ts: 3500, payload: "{}" },
        { id: 5, seq: 5, type: "integrity_blur", client_ts: 4000, payload: "{}" },
        { id: 6, seq: 6, type: "integrity_focus", client_ts: 4500, payload: "{}" },
        { id: 7, seq: 7, type: "integrity_blur", client_ts: 5000, payload: "{}" },
        {
          id: 8,
          seq: 8,
          type: "clipboard_paste",
          client_ts: 6000,
          payload: JSON.stringify({ source: "drop", length: 101 }),
        },
      ]
    );

    expect(fourSwitches101Drop.summary.blurCount).toBe(4);
    expect(fourSwitches101Drop.summary.largePasteCount).toBe(1);
    expect(fourSwitches101Drop.summary.lateSubmission).toBe(true);
    expect(fourSwitches101Drop.summary.flaggedEventCount).toBe(5);
    expect(fourSwitches101Drop.summary.flags.map((f) => f.code)).toEqual([
      "EXCESSIVE_TAB_SWITCHES",
      "LARGE_PASTE",
      "LATE_SUBMISSION",
    ]);
    // Blur #4 had no following focus.
    const lastBlur = fourSwitches101Drop.timeline.find((e) => e.seq === 7);
    expect(lastBlur.noReturnRecorded).toBe(true);

    // Background noise & large copy events trigger flags and counts.
    const noiseAndCopy = analyzeSessionTelemetry(baseSession, [
      {
        id: 1,
        seq: 1,
        type: "clipboard_copy",
        client_ts: 2000,
        payload: JSON.stringify({ source: "copy", length: 120 }),
      },
      {
        id: 2,
        seq: 2,
        type: "background_noise",
        client_ts: 3000,
        payload: JSON.stringify({ level: 40, peakDb: -10, durationMs: 1250 }),
      },
    ]);
    expect(noiseAndCopy.summary.copyCount).toBe(1);
    expect(noiseAndCopy.summary.largeCopyCount).toBe(1);
    expect(noiseAndCopy.summary.noiseCount).toBe(1);
    expect(noiseAndCopy.summary.flaggedEventCount).toBe(2);
    expect(noiseAndCopy.summary.flags.map((f) => f.code)).toEqual([
      "LARGE_COPY",
      "BACKGROUND_NOISE",
    ]);
    // Violation proof snapshots surface in violationProofs without double-counting attached triggers,
    // while camera_blocked increments cameraIssueCount and sets CAMERA_BLOCKED.
    const withProofs = analyzeSessionTelemetry(baseSession, [
      { id: 1, seq: 1, type: "integrity_blur", client_ts: 2000, payload: "{}" },
      {
        id: 2,
        seq: 2,
        type: "snapshot",
        client_ts: 2000,
        payload: JSON.stringify({
          dataUrl: "data:image/jpeg;base64,/9j/AA==",
          source: "webcam",
          violation: true,
          reason: "tab_switch",
          detail: "Left assessment (blur)",
        }),
      },
      {
        id: 3,
        seq: 3,
        type: "snapshot",
        client_ts: 5000,
        payload: JSON.stringify({
          dataUrl: "data:image/jpeg;base64,/9j/AA==",
          source: "webcam",
          violation: true,
          reason: "camera_blocked",
          detail: "Camera lens appears blocked",
        }),
      },
      {
        id: 4,
        seq: 4,
        type: "external_device",
        client_ts: 6000,
        payload: JSON.stringify({
          subtype: "external_display",
          label: "External Display Detected",
          detail: "Secondary monitor detected",
          deviceKind: "display",
        }),
      },
      {
        id: 5,
        seq: 5,
        type: "snapshot",
        client_ts: 6000,
        payload: JSON.stringify({
          dataUrl: "data:image/jpeg;base64,/9j/AA==",
          source: "webcam",
          violation: true,
          reason: "external_device",
          detail: "Secondary monitor detected",
        }),
      },
    ]);
    expect(withProofs.summary.blurCount).toBe(1);
    expect(withProofs.summary.cameraIssueCount).toBe(1);
    expect(withProofs.summary.externalDeviceCount).toBe(1);
    expect(withProofs.summary.mobileCount).toBe(0);
    expect(withProofs.summary.violationProofCount).toBe(3);
    expect(withProofs.summary.flaggedEventCount).toBe(3);
    expect(withProofs.violationProofs).toHaveLength(3);
    expect(withProofs.violationProofs[0].label).toBe("Tab / Window Switch");
    expect(withProofs.violationProofs[2].label).toBe("External Device / Display");
    expect(withProofs.summary.flags.map((f) => f.code)).toEqual([
      "CAMERA_BLOCKED",
      "EXTERNAL_DEVICE",
    ]);

    const withMobile = analyzeSessionTelemetry(baseSession, [
      {
        id: 1,
        seq: 1,
        type: "external_device",
        client_ts: 4000,
        payload: JSON.stringify({
          subtype: "mobile_phone_detected",
          label: "Mobile Phone Detected",
          detail: "Handheld mobile phone detected on camera",
          deviceKind: "camera_vision",
        }),
      },
      {
        id: 2,
        seq: 2,
        type: "snapshot",
        client_ts: 4000,
        payload: JSON.stringify({
          dataUrl: "data:image/jpeg;base64,/9j/AA==",
          source: "webcam",
          violation: true,
          reason: "mobile_phone",
          detail: "Handheld mobile phone detected on camera",
        }),
      },
    ]);
    expect(withMobile.summary.mobileCount).toBe(1);
    expect(withMobile.summary.externalDeviceCount).toBe(1);
    expect(withMobile.violationProofs[0].label).toBe("Mobile Phone Detected");
    expect(withMobile.summary.flags.map((f) => f.code)).toEqual([
      "MOBILE_PHONE_DETECTED",
      "EXTERNAL_DEVICE",
    ]);

    const withFaceAlerts = analyzeSessionTelemetry(baseSession, [
      {
        id: 1,
        seq: 1,
        type: "face_violation",
        client_ts: 4000,
        payload: JSON.stringify({
          subtype: "multiple_faces",
          label: "Multiple Faces Detected",
          detail: "2 faces visible in camera view",
          count: 2,
        }),
      },
      {
        id: 2,
        seq: 2,
        type: "snapshot",
        client_ts: 4000,
        payload: JSON.stringify({
          dataUrl: "data:image/jpeg;base64,/9j/AA==",
          source: "webcam",
          violation: true,
          reason: "multiple_faces",
          detail: "2 faces visible in camera view",
        }),
      },
    ]);
    expect(withFaceAlerts.summary.faceIssueCount).toBe(1);
    expect(withFaceAlerts.violationProofs[0].label).toBe(
      "Multiple Faces Detected"
    );
    expect(withFaceAlerts.summary.flags.map((f) => f.code)).toEqual([
      "FACE_VIOLATION",
    ]);
  });

  it("UC-06: produces safe fallback timeline entries for corrupt, unknown, missing, and empty telemetry", () => {
    const session = { id: "s2", started_at: 10_000, late: 0 };
    expect(formatRelativeOffset(75_000, 10_000)).toBe("+01:05");
    expect(formatRelativeOffset(null, 10_000)).toBeNull();

    const empty = analyzeSessionTelemetry(session, []);
    expect(empty.timeline).toEqual([]);

    const analyzed = analyzeSessionTelemetry(session, [
      { id: 1, seq: 1, type: "integrity_blur", client_ts: 15_000, payload: "{}" },
      { id: 2, seq: 3, type: "clipboard_paste", client_ts: 20_000, payload: "{broken" },
      { id: 3, seq: 4, type: "mystery_type", client_ts: 25_000, payload: "{}" },
      { id: 4, seq: 5, type: "integrity_focus", client_ts: null, payload: "{}" },
    ]);

    expect(analyzed.timeline.map((t) => t.kind)).toEqual([
      "event",
      "missing",
      "unreadable",
      "unreadable",
      "unreadable",
    ]);
    expect(analyzed.timeline[0].noReturnRecorded).toBe(true);
    expect(analyzed.timeline[1]).toMatchObject({
      kind: "missing",
      fromSeq: 2,
      toSeq: 2,
      label: "Missing events",
    });

    const rosterCounts = countFlaggedEventsBySession([
      { session_id: "s2", type: "integrity_blur", payload: "{}" },
      {
        session_id: "s2",
        type: "clipboard_paste",
        payload: JSON.stringify({ length: 150 }),
      },
      { session_id: "s2", type: "clipboard_paste", payload: "{corrupt" },
    ]);
    expect(rosterCounts.get("s2")).toBe(2);
  });
});
