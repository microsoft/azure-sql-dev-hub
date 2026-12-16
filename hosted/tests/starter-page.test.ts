import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { temp } from "./temp.ts";
import { starterPage } from "../scripts/starter-page.ts";
import { settings } from "../scripts/hosting.ts";
import { packageStarter } from "../scripts/starter.ts";
import { controls } from "../packages/checks/controls.ts";
import { archive } from "../packages/contracts/integrity.ts";
import { sha256 } from "../packages/contracts/index.ts";

test("distribute only an original starter on active builds and omit the ZIP for launch and package holds", async () => {
  const { files, hash } = await packageStarter();
  const config = settings(hash, { HUB_URL: "http://127.0.0.1:4175/developer-hub/" });
  for (const value of ["", "launch", "package", "save,verify,deploy,github", "github,launch"]) {
    const dir = temp();
    try {
      const switches = controls(hash, config.build, value);
      await starterPage(dir.root, files, config, switches);
      const html = readFileSync(join(dir.root, "starter.html"), "utf8");
      const output = readdirSync(dir.root).sort();
      assert.ok(html.includes('href="http://127.0.0.1:4175/developer-hub/templates/"'));
      assert.doesNotMatch(html, /<(?:form|iframe|script)\b|\/api\/|\/starter\.json|\/app\.js/);
      if (value.includes("launch") || value.includes("package")) {
        assert.deepEqual(output, ["starter.css", "starter.html"]);
        assert.match(html, /downloads are paused/);
        assert.doesNotMatch(html, /download=|\.zip|data-digest/);
      } else {
        const expected = archive(files);
        const digest = (await sha256(expected)).slice(7);
        const zip = "task-board-" + digest + ".zip";
        assert.deepEqual(output, ["starter.css", "starter.html", zip]);
        assert.ok(html.includes('href="/' + zip + '"'));
        assert.ok(html.includes("<code data-digest>" + digest + "</code>"));
        assert.ok(readFileSync(join(dir.root, zip)).equals(expected));
      }
    } finally {
      dir.dispose();
    }
  }
});
