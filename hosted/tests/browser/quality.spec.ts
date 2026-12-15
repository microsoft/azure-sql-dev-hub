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
