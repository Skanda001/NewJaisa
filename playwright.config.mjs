import { defineConfig, devices } from "@playwright/test";
import constants from "./tests/e2e/constants.cjs";

const {
  MAIN_PORT,
  SHORT_PORT,
  MAIN_BASE_URL,
  SHORT_BASE_URL,
  E2E_REVIEWER_PASSWORD,
} = constants;

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: "./tests/e2e/global-setup.mjs",
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: MAIN_BASE_URL,
    trace: "on-first-retry",
    ...devices["Desktop Chrome"],
    permissions: ["camera", "microphone"],
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    },
  },
  webServer: [
    {
      command: `node ./node_modules/next/dist/bin/next start -p ${MAIN_PORT} -H 127.0.0.1`,
      url: MAIN_BASE_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        DATABASE_PATH: "./data/e2e-main.db",
        REVIEWER_PASSWORD: E2E_REVIEWER_PASSWORD,
        ASSESSMENT_DURATION_SECONDS: "900",
      },
    },
    {
      command: `node ./node_modules/next/dist/bin/next start -p ${SHORT_PORT} -H 127.0.0.1`,
      url: SHORT_BASE_URL,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...process.env,
        DATABASE_PATH: "./data/e2e-short.db",
        REVIEWER_PASSWORD: E2E_REVIEWER_PASSWORD,
        ASSESSMENT_DURATION_SECONDS: "6",
      },
    },
  ],
});
