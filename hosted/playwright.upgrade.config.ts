import { defineConfig } from "@playwright/test";
import workspace from "./playwright.config.ts";

export default defineConfig(workspace, {
  testDir: "tests/upgrades",
  outputDir: "test-results/upgrades",
});
