// Build a SQL app: template tiles (C1, C2). Adds Copy to the prompt bar, the
// three-dot menu, the placeholder for a missing picture, and rewrites each
// proof line from the core.
import { core, copyText, copyLater, flashCopied, toast, announce, bindMenu, fullPrompt, pageUrl, isDesktop, track, icon, esc } from "./common.js";

const COPIED = "Prompt copied. Paste it into your coding agent in an empty folder.";

function detailUrl(item, hash) {
  return pageUrl(`templates/${item.id}/`) + (hash || "");
}

/** Show the neutral placeholder (the template's initial) when a picture is missing. */
export function watchPicture(img) {
  if (!img) return;
  const miss = () => img.classList.add("is-missing");
  img.addEventListener("error", miss);
  if (img.complete && img.naturalWidth === 0 && img.currentSrc) miss();
}

export async function copyShort(catalog, item, btn) {
  const text = core.renderAppPrompt(catalog, item, null, { form: "short", host: "web" }).text;
  const ok = await copyText(text);
  if (ok) {
    flashCopied(btn);
    toast(COPIED, { label: "What next", href: detailUrl(item, "#make-it-yours") });
  } else {
    toast("Copy did not work in this browser. Open the template to select the prompt.", { label: "Open", href: detailUrl(item, "#prompt") });
  }
  return ok;
}

function buildMenu(catalog, item, tile, button) {
  const menu = document.createElement("div");
  menu.className = "sa-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", `Actions for ${item.title}`);
  menu.hidden = true;
  const parts = [];
  if (isDesktop()) {
    parts.push(`<a class="sa-mi" role="menuitem" href="${esc(core.vscodeRedirectLink(catalog, item, null, "hub"))}" target="_blank" rel="noopener" data-act="vscode">${icon("vscode")}Open in VS Code</a>`);
  }
  parts.push(`<button class="sa-mi" type="button" role="menuitem" data-act="full">${icon("copy")}Copy full prompt</button>`);
  if (item.starter && item.starter.status === "available" && item.starter.source) {
    parts.push(`<a class="sa-mi" role="menuitem" href="${esc(item.starter.source)}" target="_blank" rel="noopener" data-act="code">${icon("code")}Get the code</a>`);
  } else if (item.starter) {
    parts.push(`<button class="sa-mi" type="button" role="menuitem" aria-disabled="true" data-act="none">${icon("code")}Get the code<small>Coming soon</small></button>`);
  }
  menu.innerHTML = parts.join("");
  tile.appendChild(menu);
  const place = () => {
    menu.style.top = `${button.offsetTop + button.offsetHeight + 4}px`;
    menu.style.right = "8px";
  };
  const ctl = bindMenu(button, menu, { onOpen: place });
  menu.addEventListener("click", async (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (act === "none") {
      e.preventDefault();
      announce("Starter code is coming soon for this template.");
      return;
    }
    if (act === "vscode") {
      track({ action: "outboundClicked", destinationId: "sqlapp-vscode-quickstart", destinationType: "other", scenario: item.id, actionLocation: "skill-card" });
      ctl.close(false);
      return;
    }
    if (act === "code") {
      track({ action: "outboundClicked", destinationId: "sqlapp-starter-code", destinationType: "github", scenario: item.id });
      ctl.close(false);
      return;
    }
    if (act === "full") {
      ctl.close();
      const result = await copyLater(fullPrompt(catalog, item, null).then((r) => r.text));
      if (result.ok) {
        track({ action: "copyPrompt", actionLocation: "skill-card", scenario: item.id });
        toast(COPIED, { label: "What next", href: detailUrl(item, "#make-it-yours") });
      } else if (result.error) {
        toast("The full brief for this template is not published yet. Copy the short prompt instead.", { label: "Open", href: detailUrl(item, "#prompt") });
      } else {
        toast("Copy did not work in this browser. Open the template to select the prompt.", { label: "Open", href: detailUrl(item, "#prompt") });
      }
    }
  });
  return ctl;
}

/** Enhance every tile under scope. */
export function enhanceTiles(scope, catalog) {
  scope.querySelectorAll(".sa-tile").forEach((tile) => {
    if (tile.dataset.saReady) return;
    tile.dataset.saReady = "1";
    const item = core.getItem(catalog, tile.dataset.saTile);
    if (!item) return;
    watchPicture(tile.querySelector(".sa-thumb img"));
    const proof = tile.querySelector("[data-sa-proof]");
    if (proof) proof.textContent = core.proofLine(item) || "";
    const copy = tile.querySelector("[data-sa-copy]");
    if (copy) copy.addEventListener("click", () => copyShort(catalog, item, copy));
    const more = tile.querySelector("[data-sa-menu]");
    if (more) {
      let ctl = null;
      more.addEventListener(
        "click",
        (e) => {
          if (ctl) return;
          e.stopImmediatePropagation();
          ctl = buildMenu(catalog, item, tile, more);
          ctl.open();
        },
        { capture: true },
      );
      more.addEventListener("keydown", (e) => {
        if (ctl || e.key !== "ArrowDown") return;
        e.preventDefault();
        ctl = buildMenu(catalog, item, tile, more);
        ctl.open();
      });
    }
  });
}
