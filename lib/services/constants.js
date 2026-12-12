export const ASSESSMENT_QUESTION =
  "Write a JavaScript function firstUniqueChar(s) that returns the first non-repeating character, or null if there is none.";

export const STARTER_CODE = `function firstUniqueChar(s) {
  // Write your solution here

}
`;

export const DEFAULT_DURATION_SECONDS = 900;
export const GRACE_PERIOD_MS = 10_000;
export const MAX_CODE_LENGTH = 20_000;
export const MAX_NAME_LENGTH = 120;
export const MAX_EMAIL_LENGTH = 254;
export const MAX_EVENTS_PER_BATCH = 100;
export const MAX_BATCH_BYTES = 64 * 1024;
export const MAX_SNAPSHOT_DATA_URL_LENGTH = 48 * 1024;
export const MAX_PASTE_LENGTH = 1_000_000;

export const EVENT_TYPES = Object.freeze([
  "integrity_blur",
  "integrity_focus",
  "clipboard_paste",
  "clipboard_copy",
  "snapshot",
  "background_noise",
  "mic_disabled",
  "fullscreen_exit",
  "external_device",
  "face_violation",
]);

export const SUPPORTED_LANGUAGES = Object.freeze([
  "javascript",
  "python",
  "java",
  "cpp",
]);

export const TAB_SWITCH_FLAG_THRESHOLD = 3;
export const LARGE_PASTE_THRESHOLD = 100;
export const NOISE_LEVEL_FLAG_THRESHOLD = 20;
