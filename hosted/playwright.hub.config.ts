import { defineConfig } from "@playwright/test";
import { testHosts } from "./scripts/test-hosts.ts";

const baseURL = process.env.HUB_URL || "http://127.0.0.1:4175/";
export default defineConfig({
  testDir: "tests/hub",
  outputDir: "test-results/hub",
  timeout: 35000,
  workers: 2,
  expect: { timeout: 10000 },
  reporter: "line",
  use: { baseURL, viewport: { width: 1366, height: 900 }, screenshot: "only-on-failure" },
  webServer: [
    { command: "node scripts/serve-hub.ts", url: baseURL, reuseExistingServer: !process.env.CI },
    { command: "node scripts/serve.ts", url: testHosts().workspace, reuseExistingServer: !process.env.CI },
  ],
});
