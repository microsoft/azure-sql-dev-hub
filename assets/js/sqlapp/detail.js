// Build a SQL app: a template's page (W4 to W7, W11). The Start card's options
// feed the composed prompt, the "You need" list, the notes and the VS Code
// link, all through sqlapp-core.mjs. After a copy the card shows the handoff
// coach; Open in VS Code shows the opening state with fallbacks.
import {
  core, root, loadCatalog, catalogFailed, copyText, copyLater, flashCopied, toast, announce, track, icon, esc,
  bindAgentSelects, getAgent, agentOf, harnessId, trackTopbar, renderSegments, wordNote, fetchBrief, briefUrl, bindMenu,
} from "./common.js";
import { enhanceTiles, watchPicture } from "./tiles.js";
import { enhancePromptCards } from "./promptcards.js";
import { drawErd } from "./erd.js";

let catalog;
try {
  catalog = await loadCatalog();
} catch (e) {
  catalogFailed(e);
}
const item = catalog && core.getItem(catalog, root.dataset.saTemplate);
if (item) init();
else if (catalog) catalogFailed(new Error(`unknown template ${root.dataset.saTemplate}`));

function init() {
  trackTopbar();
  bindAgentSelects(catalog);
  watchPicture(document.querySelector(".sa-shot img"));
  enhanceTiles(document.getElementById("related") || document.createElement("div"), catalog);
  enhancePromptCards(document.querySelector(".sa-dbody"), catalog, { tables: (item.detail && item.detail.tables) || [], location: "scenario", scenario: item.id });

  const $ = (sel) => document.querySelector(sel);
  const form = $("[data-sa-form]");
  const actions = $("[data-sa-actions]");
  const coach = $("[data-sa-coach]");
  const opening = $("[data-sa-opening]");
  const fallback = $("[data-sa-fallback]");
  const mainCopy = $("[data-sa-copy-main]");
  const startHelp = $("[data-sa-start-help]");
  const dbHelp = $("[data-sa-db-help]");
  const stackSet = $("[data-sa-stackset]");
  const notesEl = $("[data-sa-notes]");
  const needEl = $("[data-sa-need]");
  const timesEl = $("[data-sa-times]");
  const vlineEl = $("[data-sa-vline]");
  const pbText = $("[data-sa-pb-text]");
  const pbNote = $("[data-sa-pb-note]");
  const pbCopy = $("[data-sa-pb-copy]");
  const pbForms = [...document.querySelectorAll("[data-sa-pb-form] button")];
  const vscodeLinks = [...document.querySelectorAll("[data-sa-vscode]")];
  const installCode = $("[data-sa-install]");
  const briefAvailable = !!root.dataset.saBrief;

  let options = core.defaultOptions(item);
  let pbForm = "short";
  let lastCopied = { form: "short" };

  form.addEventListener("submit", (e) => e.preventDefault());

  function readOptions() {
    const start = form.querySelector('input[name="sa-start"]:checked');
    const db = form.querySelector('input[name="sa-db"]:checked');
    const stack = form.querySelector("#sa-stack");
    const addons = [...form.querySelectorAll('[data-sa-addon][aria-pressed="true"]')].map((b) => b.dataset.saAddon);
    return core.normalizeOptions(catalog, item, {
      start: start ? start.value : undefined,
      database: db ? db.value : "local",
      businessName: $("#sa-bn").value,
      addons,
      stack: stack ? stack.value : item.stack.language,
    });
  }

  function shortPrompt() {
    return core.renderAppPrompt(catalog, item, options, { form: "short", host: "web" });
  }

  function update(fromUser) {
    options = readOptions();
    if (startHelp) {
      startHelp.textContent = options.start === "starter"
        ? `Verified code. Runs in about ${core.minutesFor(item, "starter") || 2} minutes.`
        : (item.alsoGenerate || []).length ? "Your agent builds it from the brief. Pick another stack if you like." : "Your agent builds it from the brief.";
    }
    const db = catalog.taxonomy.databases.find((d) => d.id === options.database);
    if (dbHelp && db) dbHelp.textContent = db.helper;
    if (stackSet) stackSet.hidden = options.start !== "generate";

    notesEl.replaceChildren(...core.optionNotes(catalog, item, options).map((n) => {
      const p = document.createElement("p");
      p.className = `sa-note sa-note-${n.kind}`;
      p.innerHTML = `${icon(n.kind === "warning" ? "warning" : "info", 16)}<span>${esc(n.text)}</span>`;
      return p;
    }));
    needEl.replaceChildren(...core.youNeed(catalog, item, options, "web").map((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      return li;
    }));
    if (timesEl) timesEl.replaceChildren(...core.timeLines(item).map((t) => {
      const s = document.createElement("span");
      s.textContent = t;
      return s;
    }));
    if (vlineEl) vlineEl.textContent = core.verifiedLine(catalog, item, getAgent(catalog)) || "";
    const link = core.vscodeRedirectLink(catalog, item, options, "hub");
    vscodeLinks.forEach((a) => (a.href = link));
    renderPromptBlock();
    if (fromUser) showActions(false);
  }

  form.addEventListener("change", () => update(true));
  $("#sa-bn").addEventListener("input", () => update(true));
  form.querySelectorAll("[data-sa-addon]").forEach((b) => b.addEventListener("click", () => {
    b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
    update(true);
  }));
  document.addEventListener("sa-agent", () => {
    if (vlineEl) vlineEl.textContent = core.verifiedLine(catalog, item, getAgent(catalog)) || "";
    installCode.textContent = agentOf(catalog, getAgent(catalog)).install;
  });
  installCode.textContent = agentOf(catalog, getAgent(catalog)).install;

  // -------------------------------------------------------------------------------------------
  // Prompt block (C15)

  let fullText = null;
  function renderPromptBlock() {
    pbForms.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.form === pbForm)));
    if (pbForm === "short") {
      renderSegments(pbText, shortPrompt().segments);
      pbText.classList.remove("is-full");
      pbNote.hidden = true;
      return;
    }
    pbText.classList.add("is-full");
    pbText.textContent = "Loading the full prompt";
    pbNote.hidden = true;
    fetchBrief(briefUrl(catalog, item)).then((briefText) => {
      if (pbForm !== "full") return;
      const r = core.renderAppPrompt(catalog, item, options, { form: "full", host: "web", briefText });
      fullText = r.text;
      renderSegments(pbText, r.segments);
      pbNote.textContent = wordNote(r.text);
      pbNote.hidden = false;
    }).catch(() => {
      if (pbForm !== "full") return;
      pbText.classList.remove("is-full");
      pbText.textContent = "The full brief could not be loaded. Copy the short prompt, which links to the brief, or try again later.";
    });
  }
  pbForms.forEach((b) => b.addEventListener("click", () => {
    if (b.disabled) return;
    pbForm = b.dataset.form;
    renderPromptBlock();
  }));
  pbCopy.addEventListener("click", () => doCopy(pbForm, pbCopy, "sqlapp-prompt-block", true));

  // -------------------------------------------------------------------------------------------
  // Copy, the handoff coach (W7) and the clipboard fallback

  function textFor(form) {
    return form === "full"
      ? fetchBrief(briefUrl(catalog, item)).then((briefText) => core.renderAppPrompt(catalog, item, options, { form: "full", host: "web", briefText }).text)
      : Promise.resolve(shortPrompt().text);
  }

  async function doCopy(form, btn, location, inline) {
    const result = form === "full" ? await copyLater(textFor("full")) : { ok: await copyText(shortPrompt().text), error: null };
    if (result.ok) {
      lastCopied = { form };
      if (form === "full" || location !== "sqlapp-start-card") {
        track({ action: "copyPrompt", actionLocation: location, scenario: item.id });
      }
      if (inline) {
        flashCopied(btn);
        announce("Prompt copied");
      } else {
        showCoach();
      }
      return true;
    }
    if (result.error) {
      announce("The full brief is not published yet.");
      toast("The full brief for this template is not published yet. Copy the short prompt instead.");
      return false;
    }
    showFallback(form === "full" ? fullText || shortPrompt().text : shortPrompt().text);
    return false;
  }

  function hideAll() {
    actions.hidden = true;
    coach.hidden = true;
    opening.hidden = true;
    fallback.hidden = true;
  }
  function showActions(focus) {
    clearTimeout(lateTimer);
    hideAll();
    actions.hidden = false;
    if (focus) (actions.querySelector(".sa-split").hidden ? actions.querySelector("[data-sa-vscode]") : mainCopy).focus();
  }
  function showCoach() {
    hideAll();
    coach.hidden = false;
    coach.focus();
  }
  function showFallback(text) {
    hideAll();
    actions.hidden = false;
    fallback.hidden = false;
    const ta = fallback.querySelector("textarea");
    ta.value = text;
    ta.focus();
    ta.select();
  }

  mainCopy.addEventListener("click", () => doCopy("short", mainCopy, "sqlapp-start-card", false));
  const menuBtn = $("[data-sa-copy-more]");
  const menu = $("[data-sa-copy-menu]");
  const menuCtl = bindMenu(menuBtn, menu);
  menu.querySelectorAll("[data-sa-form]").forEach((mi) => {
    if (mi.dataset.saForm === "full" && !briefAvailable) {
      mi.setAttribute("aria-disabled", "true");
      mi.insertAdjacentHTML("beforeend", "<small>Brief not published yet</small>");
    }
    mi.addEventListener("click", () => {
      if (mi.getAttribute("aria-disabled") === "true") return;
      menuCtl.close(false);
      doCopy(mi.dataset.saForm, mainCopy, "sqlapp-start-card", false);
    });
  });
  $("[data-sa-coach-close]").addEventListener("click", () => showActions(true));
  $("[data-sa-again]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    const r = lastCopied.form === "full" ? await copyLater(textFor("full")) : { ok: await copyText(shortPrompt().text) };
    if (r.ok) {
      flashCopied(btn);
      announce("Prompt copied");
    } else showFallback(shortPrompt().text);
  });
  $("[data-sa-install-copy]").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    if (await copyText(installCode.textContent)) {
      flashCopied(btn);
      announce("Command copied");
      track({ action: "contentCopied", actionLocation: "install-panel", contentId: "microsoft-sql", contentType: "harness-install", harnessId: harnessId(getAgent(catalog)) });
    }
  });

  // -------------------------------------------------------------------------------------------
  // Open in VS Code (W11)

  let lateTimer = 0;
  vscodeLinks.forEach((a) => a.addEventListener("click", () => {
    if (!a.hasAttribute("data-event")) track({ action: "outboundClicked", destinationId: "sqlapp-vscode-quickstart", destinationType: "other", scenario: item.id });
    hideAll();
    opening.hidden = false;
    opening.querySelector("[data-sa-open-late]").hidden = true;
    opening.focus();
    clearTimeout(lateTimer);
    lateTimer = window.setTimeout(() => {
      opening.querySelector("[data-sa-open-late]").hidden = false;
    }, 3000);
  }));
  $("[data-sa-opening-close]").addEventListener("click", () => showActions(true));
  $("[data-sa-instead]").addEventListener("click", () => doCopy("short", mainCopy, "sqlapp-vscode-fallback", false));

  // -------------------------------------------------------------------------------------------
  // Phone: the bottom bar with Copy prompt and Share (W6)

  const mCopy = $("[data-sa-mcopy]");
  mCopy.addEventListener("click", async () => {
    const ok = await copyText(shortPrompt().text);
    if (ok) {
      flashCopied(mCopy);
      showCoach();
      toast("Prompt copied. Paste it into your coding agent in an empty folder.", {
        label: "What next",
        href: "#start",
      });
    } else {
      showFallback(shortPrompt().text);
      document.getElementById("start").scrollIntoView();
    }
  });
  const share = $("[data-sa-share]");
  if (navigator.share) {
    share.hidden = false;
    share.addEventListener("click", () => {
      track({ action: "outboundClicked", destinationId: "sqlapp-share", destinationType: "other", scenario: item.id });
      navigator.share({ title: item.title, text: `${item.title}: ${item.tagline}`, url: location.href.split("#")[0] }).catch(() => {});
    });
  }

  // -------------------------------------------------------------------------------------------
  // SQL snippets and the data model

  document.querySelectorAll("[data-sa-snippet]").forEach((b) => b.addEventListener("click", async () => {
    const code = b.parentElement.querySelector("code");
    if (await copyText(code.textContent)) {
      flashCopied(b);
      announce("SQL copied");
    }
  }));
  const erd = $("[data-sa-erd]");
  if (erd) {
    try {
      drawErd(erd, JSON.parse(erd.dataset.saErd));
    } catch (e) {
      console.warn("[sqlapp] data model diagram", e);
    }
  }

  // Use the existing form for both desktop paths. The browser works with a
  // separate stack and sample data and never reads the prompt or business name.
  const modes = [...document.querySelectorAll('input[name="sa-mode"]')];
  if (modes.length) {
    const stack = $("[data-sa-stack-label]");
    const browserLabel = stack.textContent;
    const changeMode = () => {
      const mode = modes.find((input) => input.checked)?.value || "browser";
      const inBrowser = mode === "browser";
      const code = mode === "vscode";
      stack.textContent = inBrowser ? browserLabel : item.stack.label;
      $("[data-sa-browser-start]").hidden = !inBrowser;
      $("[data-sa-other-start]").hidden = inBrowser;
      $(".sa-workspace-mobile").hidden = !inBrowser;
      $("[data-sa-mobile-code]").hidden = !code;
      mCopy.hidden = inBrowser || code;
      const launch = actions.querySelector("[data-sa-vscode]");
      launch.hidden = !code;
      launch.classList.toggle("sa-desk", !code);
      launch.classList.toggle("sa-btn-p", code);
      launch.classList.toggle("sa-btn-s", !code);
      actions.querySelector(".sa-split").hidden = code;
      showActions(false);
    };
    if (location.hash === "#prompt") modes.find((input) => input.value === "prompt").checked = true;
    modes.forEach((input) => input.addEventListener("change", changeMode));
    changeMode();
  }

  // The prompt bar on tiles links here at #prompt; show the composed prompt there.
  update(false);
  if (location.hash === "#start") document.getElementById("start").scrollIntoView();
}
