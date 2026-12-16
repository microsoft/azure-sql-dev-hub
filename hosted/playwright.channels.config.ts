import { defineConfig } from "@playwright/test";
import workspace from "./playwright.config.ts";

// Optional coverage of desktop channels that are already installed on the
// test machine. Playwright creates its own temporary browser profiles.
export default defineConfig({
  ...workspace,
  outputDir: "test-results/channels",
  projects: ["msedge", "chrome"].map((channel) => ({
    name: channel,
    use: { browserName: "chromium" as const, channel },
  })),
});
