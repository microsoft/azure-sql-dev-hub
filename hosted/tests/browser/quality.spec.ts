import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test.describe("local release checks", () => {
  for (const scheme of ["light", "dark"] as const)
    test("keyboard, layout and automated accessibility in " + scheme, async ({ page }) => {
      test.setTimeout(100000);
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(page.locator("footer")).toContainText("Running on sample data");
      const name = page.getByLabel("Business name");
      await name.focus();
      await name.fill("Test keyboard");
      await name.press("Enter");
      await expect(page.locator("footer")).toContainText("Running on sample data");
      for (const tab of ["Design", "Data", "API", "Code", "Changes", "Project"]) {
        const button = page.locator("nav.tabs>button").filter({ hasText: tab });
        await button.focus();
        await button.press("Enter");
        await expect(button).toHaveAttribute("aria-current", "page");
        if (tab === "Code") await expect(page.locator(".view-line").first()).toBeVisible();
        const audit = await new AxeBuilder({ page })
          .setLegacyMode()
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect
          .soft(
            audit.violations
              .filter((v) => v.impact === "critical" || v.impact === "serious")
              .map((v) => [v.id, v.nodes.map((n) => n.target)]),
            tab,
          )
          .toEqual([]);
        for (const width of [1024, 768, 390, 320, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          expect
            .soft(await page.evaluate(() => document.body.scrollWidth <= innerWidth), tab + " at " + width)
            .toBe(true);
        }
      }
    });

  test("a corrupted starter fails before execution", async ({ page }) => {
    await page.route("**/starter.json", async (route) => {
      const original = await route.fetch();
      const data = await original.json();
      data.files["model/app.json"] += " ";
      await route.fulfill({ response: original, json: data });
    });
    await page.goto("/");
    await expect(page.getByText("Couldn’t verify the starter")).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
  });

  test("a worker fault can be restarted without losing edits", async ({ page }) => {
    await page.addInitScript(() => {
      const native = window.Worker;
      Object.defineProperty(window, "Worker", {
        value: class extends native {
          constructor(url: string, options?: WorkerOptions) {
            super(url, options);
            if (url.includes("compile.js"))
              document.addEventListener("test-worker-fault", () => this.dispatchEvent(new Event("error")), {
                once: true,
              });
          }
        },
      });
    });
    await page.goto("/");
    await expect(page.locator("footer")).toContainText("Running on sample data");
    await page.getByRole("button", { name: "Use grape" }).click();
    const doc = page.frameLocator("iframe").locator("html");
    await expect(doc).toHaveAttribute("data-theme", "grape");
    await page.evaluate(() => document.dispatchEvent(new Event("test-worker-fault")));
    await expect(page.locator(".warning")).toContainText("compiler stopped");
    await page.getByRole("button", { name: "Restart preview" }).click();
    await expect(page.locator("footer")).toContainText("Running on sample data");
    await expect(doc).toHaveAttribute("data-theme", "grape");
  });
});

for (const scheme of ["light", "dark"] as const)
  test("publish review accessibility and responsive widths in " + scheme, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    await expect(page.locator("footer")).toContainText("Running on sample data");
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("button", { name: "Connect demo account" }).click();
    await page.getByLabel("Run verification after saving").check();
    const panel = page.getByRole("dialog");
    await expect(panel).toBeVisible();
    const audit = await new AxeBuilder({ page })
      .setLegacyMode()
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect
      .soft(
        audit.violations
          .filter((v) => ["critical", "serious"].includes(v.impact || ""))
          .map((v) => [v.id, v.nodes.map((n) => n.target)]),
      )
      .toEqual([]);
    for (const width of [1024, 768, 740, 390, 320, 1440]) {
      await page.setViewportSize({ width, height: 760 });
      expect
        .soft(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth), scheme + " at " + width)
        .toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Publish", exact: true })).toBeFocused();
  });

import type { Page } from "@playwright/test";

async function auditStep(page: Page, label: string) {
  const panel = page.locator("dialog[open]");
  await expect(panel).toHaveCount(1);
  const results = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect
    .soft(
      results.violations.map((rule) => [rule.id, ...rule.nodes.slice(0, 4).map((node) => node.target)]),
      label,
    )
    .toEqual([]);
  for (const width of [320, 740, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    const overflow = await panel.evaluate((node) => {
      if (node.scrollWidth <= node.clientWidth && document.body.scrollWidth <= innerWidth) return [];
      const right = node.getBoundingClientRect().right;
      return Array.from(node.querySelectorAll("*"))
        .filter((el) => el.getBoundingClientRect().right > right + 1)
        .slice(0, 5)
        .map((el) => el.tagName + "." + el.className)
        .concat("overflow");
    });
    expect.soft(overflow, label + " at " + width).toEqual([]);
  }
}

for (const colorScheme of ["light", "dark"] as const) {
  test("deploy and manage with keyboard and accessible review steps in " + colorScheme, async ({ page }) => {
    test.setTimeout(130000);
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const press = async (name: string) => {
      await expect(button(name)).toBeEnabled();
      await button(name).press("Enter");
    };
    await page.goto("/");
    await expect(page.locator("footer")).toContainText("Running on sample data");
    await press("Publish");
    await press("Connect demo account");
    await page.getByLabel("Run verification after saving").press("Space");
    await page.getByLabel(/Simulate accepting/).press("Space");
    await press("Save and verify");
    await press("Continue to Azure");
    await press("Connect demo Azure");
    await expect(page.locator("#subscription option")).toHaveCount(4);
    await page.locator("#subscription").selectOption({ index: 1 });
    await press("Check subscription");
    await expect(button("Review deployment")).toBeDisabled();
    await auditStep(page, "Cost and network choices");
    await page.getByLabel(/I accept the public SQL/).press("Space");
    await press("Review deployment");
    await expect(page.locator(".publish-steps")).toBeFocused();
    await auditStep(page, "Approved inventory");
    await page.getByLabel(/I reviewed the code/).press("Space");
    await page.getByLabel(/Simulate cost approval/).press("Space");
    await press("Deploy test app");
    await expect(button("Simulate reviewer approval")).toBeEnabled();
    await auditStep(page, "Independent approval");
    await press("Simulate reviewer approval");
    await expect(button("Simulate app check")).toBeEnabled();
    await auditStep(page, "Receipt");
    await press("Trouble checking the app?");
    await auditStep(page, "Visitor consent");
    await press("Hide check help");
    await press("Open project");
    await press("Manage resources");
    await press("Refresh resources");
    await expect(button("Stop app")).toBeEnabled();
    await auditStep(page, "Inventory management");
    await press("Stop app");
    await expect(button("Confirm stop app")).toBeEnabled();
    await auditStep(page, "Confirmation");
    await press("Cancel");
    await page.keyboard.press("Escape");
    await expect(button("Manage resources")).toBeFocused();
  });
}
test("agent handoff, diff and review stay accessible at narrow widths", async ({ page }) => {
  test.setTimeout(100000);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/?intent=agent");
  await expect(page.getByLabel("Where to work")).toBeVisible();
  await auditStep(page, "Agent choice");
  await button("Review GitHub save").click();
  await button("Connect demo account").click();
  await button("Save and review task").click();
  await expect(button("Commit reviewed brief")).toBeDisabled();
  await auditStep(page, "Review brief");
  await page.getByLabel(/I reviewed the request/).check();
  await button("Commit reviewed brief").click();
  await page.getByLabel(/Simulate approval/).check();
  await button("Prepare handoff").click();
  await expect(button("Simulate pull request")).toBeEnabled();
  await auditStep(page, "Handoff");
  await button("Simulate pull request").click();
  await expect(button("Try proposed app")).toBeEnabled();
  await auditStep(page, "Review changes");
  await button("Try proposed app").click();
  await expect(
    page.frameLocator("iframe[title='Proposed app']").getByText("Sketch the launch page"),
  ).toBeVisible();
  await auditStep(page, "Proposal preview");
});

test("forced colors at 320 pixels keep publish reachable and return focus after Escape", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 570 });
  await page.goto("/");
  await expect(page.locator("footer")).toContainText("Running on sample data");
  const publish = page.getByRole("button", { name: "Publish", exact: true });
  await page.getByLabel("Business name").focus();
  await page.keyboard.press("Tab");
  const tools = page.getByRole("button", { name: "Workspace tools" });
  await expect(tools).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Diagnostics and privacy" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tools).toBeFocused();
  for (const item of ["Preview", "Properties", "Data", "Publish"]) {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: item, exact: true })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Connect demo account" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toContainText("Connected as demo-owner");
  await page.keyboard.press("Tab");
  await expect(dialog.locator(":focus")).toHaveCount(1);
  await expect(dialog.locator(":focus")).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(publish).toBeFocused();
  await expect(publish).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
