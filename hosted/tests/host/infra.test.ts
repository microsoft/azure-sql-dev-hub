import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("the compiled Bicep creates only the two reviewed static sites", () => {
  const result = execFileSync(
    process.env.BICEP_EXE || "bicep",
    ["build", "infra/sites.bicep", "--no-restore", "--stdout"],
    { encoding: "utf8", windowsHide: true },
  );
  const template = JSON.parse(result.replace(/^\uFEFF/, ""));
  assert.deepEqual(Object.keys(template.parameters).sort(), ["location", "prefix", "skuName"]);
  assert.ok(!Object.values<object>(template.parameters).some((p) => "defaultValue" in p));
  assert.deepEqual(template.parameters.skuName.allowedValues, ["Free", "Standard"]);
  assert.deepEqual(template.variables.roles, ["workspace", "preview"]);
  assert.equal(template.resources.length, 1);
  const [site] = template.resources;
  assert.equal(site.type, "Microsoft.Web/staticSites");
  assert.equal(site.apiVersion, "2025-03-01");
  assert.equal(site.copy.count, "[length(variables('roles'))]");
  assert.deepEqual(site.sku, { name: "[parameters('skuName')]", tier: "[parameters('skuName')]" });
  assert.deepEqual(site.properties, {
    stagingEnvironmentPolicy: "Disabled",
    buildProperties: { skipGithubActionWorkflowGeneration: true },
  });
  assert.deepEqual(Object.keys(template.outputs).sort(), ["previewOrigin", "workspaceOrigin"]);
  for (const [index, name] of template.variables.roles.entries()) {
    const value = template.outputs[name + "Origin"].value;
    assert.ok(
      value.includes("https://") &&
        value.includes("defaultHostname") &&
        value.includes("variables('roles')[" + index + "]"),
    );
  }
  assert.doesNotMatch(
    result,
    /listSecrets|listKeys|token|connectionString|repositoryUrl|roleAssignment|deploymentScript/i,
  );
});
