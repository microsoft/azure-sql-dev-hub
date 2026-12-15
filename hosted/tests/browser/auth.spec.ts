import { test, expect } from "@playwright/test";
import { build } from "esbuild";
import { createHash, randomBytes } from "node:crypto";
import { gateway } from "../../services/auth/src/gateway.ts";

const origin = "https://editor.example.org";
const client = "Iv23LocalExample";
const draft = "11111111-2222-3333-4444-555555555555";
const js = `
import {connect,captureGitHub} from "/oauth.js";
const target=document.querySelector("output");
const show=async(work)=>{
  try {
    const grant=await work();
    target.textContent=grant.token.length>=20 && grant.expiresAt-Date.now()<=1800000?"connected":"bad";
  }catch(e){target.textContent=e.issue||"failed";}
};
const callback=captureGitHub();
if(callback?.mode==="redirect")show(callback.complete);
else if(callback)target.textContent=callback.mode;
for(const button of document.querySelectorAll("button"))button.addEventListener("click",()=>{
  show(()=>connect("${client}","${draft}","publish",button.id,new AbortController().signal));
});
`;
let oauth = "";
test.beforeAll(async () => {
  const bundle = await build({
    entryPoints: ["packages/github/auth.ts"],
    bundle: true,
    write: false,
    format: "esm",
  });
  oauth = bundle.outputFiles[0].text;
});

for (const flow of ["popup", "redirect", "blocked", "denied", "tamper"] as const) {
  test("GitHub authorization " + flow + " with a synthetic provider", async ({ context, page }) => {
    let calls = 0;
    let challenge = "";
    const token = randomBytes(32).toString("base64url");
    const code = randomBytes(24).toString("base64url");
    const handler = gateway(
      { origin, appId: client, secret: randomBytes(32).toString("hex"), metrics: false, build: "test" },
      async (_, init) => {
        const form = init!.body as URLSearchParams;
        calls++;
        if (
          form.get("code") !== code ||
          form.get("redirect_uri") !== origin + "/github.html" ||
          createHash("sha256")
            .update(form.get("code_verifier") || "")
            .digest("base64url") !== challenge
        )
          return new Response(null, { status: 403 });
        return Response.json({
          access_token: token,
          token_type: "bearer",
          refresh_token: "unused",
          expires_in: 28800,
        });
      },
    );
    let seen = 0;
    await context.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === "https://github.com" && url.pathname === "/login/oauth/authorize") {
        const params = url.searchParams;
        seen++;
        expect(params.get("client_id")).toBe(client);
        expect(params.get("redirect_uri")).toBe(origin + "/github.html");
        expect(params.get("code_challenge_method")).toBe("S256");
        challenge = params.get("code_challenge")!;
        expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const state = flow === "tamper" ? "wrong" : params.get("state");
        const location =
          origin +
          "/github.html?state=" +
          state +
          (flow === "denied" ? "&error=access_denied" : "&code=" + code);
        // A provider document performs its own navigation so the callback is
        // intercepted too, including on WebKit which cannot fulfill redirects.
        return route.fulfill({
          contentType: "text/html",
          body: "<script>location.replace(" + JSON.stringify(location) + ")</script>",
        });
      }
      if (url.origin !== origin) return route.abort();
      if (url.pathname.startsWith("/api/")) {
        const result = await handler(
          url.pathname.endsWith("begin") ? "begin" : "exchange",
          new Request(request.url(), {
            method: "POST",
            headers: await request.allHeaders(),
            body: request.postData(),
          }),
        );
        return route.fulfill({ status: result.status, headers: result.headers, json: result.jsonBody });
      }
      if (url.pathname === "/app.js" || url.pathname === "/oauth.js")
        return route.fulfill({
          contentType: "text/javascript",
          body: url.pathname === "/app.js" ? js : oauth,
        });
      return route.fulfill({
        contentType: "text/html",
        headers: { "Referrer-Policy": "no-referrer", "Cache-Control": "no-store" },
        body: '<button id="popup">popup</button><button id="redirect">redirect</button><output></output><script src="/app.js" type="module"></script>',
      });
    });
    await page.goto(origin);
    if (flow === "blocked")
      await page.evaluate(() => {
        window.open = () => null;
      });
    await page.locator(flow === "popup" || flow === "blocked" ? "#popup" : "#redirect").click();
    const success = flow === "popup" || flow === "redirect";
    await expect(page.locator("output")).toHaveText(
      success ? "connected" : flow === "blocked" ? "popup" : flow === "denied" ? "denied" : "problem",
    );
    if (flow === "redirect") expect(page.url()).toBe(origin + "/?draft=" + draft);
    expect(page.url()).not.toContain("code=");
    expect(page.url()).not.toContain("state=");
    expect(calls).toBe(success ? 1 : 0);
    expect(seen).toBe(flow === "blocked" ? 0 : 1);
    const stores = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
    expect(stores).not.toContain(token);
    expect(stores).not.toContain(code);
    expect(stores).toBe("[{},{}]");
  });
}
