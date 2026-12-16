import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/journey",
  testMatch: "**/release.spec.ts",
  workers: 1,
  timeout: 600000,
  expect: { timeout: 20000 },
  reporter: "line",
  use: {
    baseURL,
    actionTimeout: 20000,
    navigationTimeout: 20000,
    browserName: "chromium",
    viewport: { width: 1440, height: 940 },
    trace: "off",
    screenshot: "off",
    serviceWorkers: "block",
  },
  webServer: {
    command: "node scripts/serve.ts",
    cwd: process.cwd(),
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
