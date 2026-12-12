import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env.CI);
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3100";
const parsedBaseURL = new URL(baseURL);
const webServerPort =
  parsedBaseURL.port || (parsedBaseURL.protocol === "https:" ? "443" : "80");
const skipWebServer = process.env.E2E_SKIP_WEBSERVER === "1";
// The surface parity spec compares the live embed and standalone scenes, so
// no other spec may place orders while it runs: E2E_SURFACE_PARITY=1 runs it
// alone (pnpm test:e2e:parity), and the default run leaves it out.
const SURFACE_PARITY = /visualizer-surface-parity\.spec\.ts$/;
const surfaceParityOnly = process.env.E2E_SURFACE_PARITY === "1";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 2 : undefined,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    baseURL,
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    // Disable entrance animations (gated behind prefers-reduced-motion in
    // globals.css) so layout assertions measure settled, final positions.
    contextOptions: { reducedMotion: "reduce" },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    surfaceParityOnly
      ? {
          name: "surface-parity",
          use: { ...devices["Desktop Chrome"] },
          testMatch: SURFACE_PARITY,
        }
      : {
          name: "chromium",
          use: { ...devices["Desktop Chrome"] },
          testIgnore: SURFACE_PARITY,
        },
  ],
  outputDir: "test-results",
  webServer: skipWebServer
    ? undefined
    : {
        command: `pnpm --filter @mini-commerce/web exec next dev --port ${webServerPort}`,
        url: baseURL,
        reuseExistingServer: !isCI,
        timeout: 120_000,
      },
});
