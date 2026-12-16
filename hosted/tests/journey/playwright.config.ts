import { defineConfig } from "@playwright/test";

import { testHosts } from "../../scripts/test-hosts.ts";
const { workspace: baseURL } = testHosts();
export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/journey",
  testMatch: ["**/release.spec.ts", "**/changes.spec.ts", "**/continuity.spec.ts"],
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
