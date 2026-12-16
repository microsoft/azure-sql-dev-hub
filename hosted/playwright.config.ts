import { defineConfig } from "@playwright/test";
import { testHosts } from "./scripts/test-hosts.ts";
const { workspace: baseURL } = testHosts();
export default defineConfig({
  testDir: "tests/browser",
  outputDir: "test-results/browser",
  testMatch: "**/*.spec.ts",
  timeout: 60000,
  workers: 3,
  expect: { timeout: 14000 },
  reporter: "line",
  use: {
    baseURL,
    viewport: { width: 1440, height: 940 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: (["chromium", "firefox", "webkit"] as const).map((browserName) => ({
    name: browserName,
    use: { browserName },
    testIgnore: browserName === "chromium" ? [] : ["**/quality.spec.ts"],
  })),
  webServer: {
    command: "node scripts/serve.ts",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
