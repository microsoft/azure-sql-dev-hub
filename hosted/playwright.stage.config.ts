import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests/stage",
  outputDir: "test-results/stage",
  testMatch: "**/*.spec.ts",
  timeout: 60000,
  workers: 3,
  expect: { timeout: 15000 },
  reporter: "line",
  use: { viewport: { width: 1400, height: 880 }, trace: "off", screenshot: "off", serviceWorkers: "block" },
  projects: (["chromium", "firefox", "webkit"] as const).map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
});
