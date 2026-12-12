import { describe, expect, it } from "vitest";
import { MAX_CODE_LENGTH } from "@/lib/services/constants.js";
import {
  isValidSnapshotDataUrl,
  isValidUuid,
  normalizeEmail,
  validateCodeSubmission,
  validateEventsBatchBody,
  validateOnboardingInput,
  validateScoreInput,
  validateTelemetryEvent,
} from "@/lib/services/validation.js";

const VALID_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==";

describe("Validation rules", () => {
  it("UC-01: validates onboarding input and normalizes email", () => {
    const ok = validateOnboardingInput({
      name: "  Jane Doe  ",
      email: "  Jane.Doe@Example.COM ",
      consent: true,
    });
    expect(ok).toEqual({
      valid: true,
      errors: {},
      data: {
        name: "Jane Doe",
        email: "jane.doe@example.com",
        consent: true,
      },
    });

    const empty = validateOnboardingInput({
      name: "   ",
      email: "not-an-email",
      consent: false,
    });
    expect(empty.valid).toBe(false);
    expect(empty.errors.name).toBeTruthy();
    expect(empty.errors.email).toBeTruthy();
    expect(empty.errors.consent).toBeTruthy();

    // Consent must be strictly boolean true.
    const truthyConsent = validateOnboardingInput({
      name: "Jane",
      email: "jane@example.com",
      consent: "true",
    });
    expect(truthyConsent.valid).toBe(false);
    expect(truthyConsent.errors.consent).toBeTruthy();
    expect(normalizeEmail("  Test@Foo.ORG ")).toBe("test@foo.org");
  });

  it("UC-05: validates code submission length up to 20,000 characters", () => {
    expect(validateCodeSubmission({ code: "a".repeat(MAX_CODE_LENGTH) }).valid).toBe(
      true
    );
    expect(
      validateCodeSubmission({ code: "a".repeat(MAX_CODE_LENGTH + 1) }).valid
    ).toBe(false);
    expect(validateCodeSubmission({ code: 123 }).valid).toBe(false);
    expect(validateCodeSubmission(null).valid).toBe(false);
  });

  it("UC-06: validates reviewer score integer bounds (0-100) and UUID format", () => {
    expect(validateScoreInput({ score: 0 })).toEqual({ valid: true, score: 0 });
    expect(validateScoreInput({ score: 100 })).toEqual({
      valid: true,
      score: 100,
    });
    expect(validateScoreInput({ score: -1 }).valid).toBe(false);
    expect(validateScoreInput({ score: 101 }).valid).toBe(false);
    expect(validateScoreInput({ score: 88.5 }).valid).toBe(false);
    expect(validateScoreInput({ score: "90" }).valid).toBe(false);

    expect(isValidUuid("11111111-1111-4111-8111-111111111111")).toBe(true);
    expect(isValidUuid("not-a-uuid")).toBe(false);
  });

  it("UC-02 & UC-03: validates telemetry events and canonicalizes payloads", () => {
    const pasteZero = validateTelemetryEvent({
      clientEventId: "evt-1",
      seq: 1,
      type: "clipboard_paste",
      clientTs: 1234.6,
      payload: { length: 0, source: "paste", leakedText: "should-strip" },
    });
    expect(pasteZero.valid).toBe(true);
    expect(pasteZero.event.clientTs).toBe(1235);
    expect(pasteZero.event.payload).toEqual({ source: "paste", length: 0 });

    const dropEvent = validateTelemetryEvent({
      clientEventId: "evt-2",
      seq: 2,
      type: "clipboard_paste",
      clientTs: 2000,
      payload: { length: 101, source: "drop" },
    });
    expect(dropEvent.valid).toBe(true);
    expect(dropEvent.event.payload).toEqual({ source: "drop", length: 101 });

    const invalidType = validateTelemetryEvent({
      clientEventId: "evt-3",
      seq: 3,
      type: "unknown_event",
      clientTs: 2000,
      payload: {},
    });
    expect(invalidType.valid).toBe(false);

    const invalidSnapshot = validateTelemetryEvent({
      clientEventId: "evt-4",
      seq: 4,
      type: "snapshot",
      clientTs: 2000,
      payload: { dataUrl: "data:image/png;base64,AAAA" },
    });
    expect(invalidSnapshot.valid).toBe(false);
    expect(isValidSnapshotDataUrl(VALID_JPEG)).toBe(true);

    const validSnapshot = validateTelemetryEvent({
      clientEventId: "evt-5",
      seq: 5,
      type: "snapshot",
      clientTs: 2000,
      payload: { dataUrl: VALID_JPEG, source: "webcam" },
    });
    expect(validSnapshot.valid).toBe(true);

    const validViolationProof = validateTelemetryEvent({
      clientEventId: "evt-5b",
      seq: 6,
      type: "snapshot",
      clientTs: 2050,
      payload: {
        dataUrl: VALID_JPEG,
        source: "webcam",
        violation: true,
        reason: "large_paste",
        detail: "Pasted 140 characters into editor",
      },
    });
    expect(validViolationProof.valid).toBe(true);
    expect(validViolationProof.event.payload).toMatchObject({
      source: "webcam",
      violation: true,
      reason: "large_paste",
      detail: "Pasted 140 characters into editor",
    });

    const validCopy = validateTelemetryEvent({
      clientEventId: "evt-6",
      seq: 6,
      type: "clipboard_copy",
      clientTs: 2100,
      payload: { source: "copy", length: 55 },
    });
    expect(validCopy.valid).toBe(true);

    const validNoise = validateTelemetryEvent({
      clientEventId: "evt-7",
      seq: 7,
      type: "background_noise",
      clientTs: 2200,
      payload: { level: 34, peakDb: -12, durationMs: 1200 },
    });
    expect(validNoise.valid).toBe(true);

    const invalidNoise = validateTelemetryEvent({
      clientEventId: "evt-8",
      seq: 8,
      type: "background_noise",
      clientTs: 2200,
      payload: { level: 250 },
    });
    expect(invalidNoise.valid).toBe(false);

    const validExtDevice = validateTelemetryEvent({
      clientEventId: "evt-9",
      seq: 9,
      type: "external_device",
      clientTs: 2300,
      payload: {
        subtype: "external_display",
        label: "External Display Detected",
        detail: "Multiple monitors active",
        deviceKind: "display",
      },
    });
    expect(validExtDevice.valid).toBe(true);
    expect(validExtDevice.event.payload).toMatchObject({
      subtype: "external_display",
      label: "External Display Detected",
      deviceKind: "display",
    });

    const validFaceViolation = validateTelemetryEvent({
      clientEventId: "evt-10",
      seq: 10,
      type: "face_violation",
      clientTs: 2400,
      payload: {
        subtype: "multiple_faces",
        label: "Multiple Faces Detected",
        detail: "2 faces visible in camera view",
        count: 2,
      },
    });
    expect(validFaceViolation.valid).toBe(true);
    expect(validFaceViolation.event.payload).toMatchObject({
      subtype: "multiple_faces",
      label: "Multiple Faces Detected",
      count: 2,
    });

    expect(validateEventsBatchBody({ events: [] }).valid).toBe(true);
    expect(validateEventsBatchBody({ events: "bad" }).valid).toBe(false);
  });
});
