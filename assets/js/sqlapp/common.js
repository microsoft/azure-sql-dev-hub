// Build a SQL app: helpers shared by the gallery, a template's page, the prompt
// library and the home page strip. Page logic only: filtering, counts, proof
// lines and prompt text all come from sqlapp-core.mjs, re-exported here.
import * as core from "./sqlapp-core.mjs";

export { core };

export const root = document.querySelector(".sa[data-sa-catalog]");
const BASE = (root && root.dataset.saBase) || "/";

/** A path on this site, under its baseurl. */
export function pageUrl(path) {
  return BASE.replace(/\/$/, "") + "/" + String(path).replace(/^\//, "");
}

let catalogPromise = null;
/** The catalog, fetched once per page from /templates/catalog.json. */
export function loadCatalog() {
  if (!catalogPromise) {
    catalogPromise = fetch(root.dataset.saCatalog, { credentials: "same-origin" }).then((r) => {
      if (!r.ok) throw new Error(`catalog ${r.status}`);
      return r.json();
    }).then((catalog) => {
      let descriptor;
      try { descriptor = JSON.parse(root.dataset.saBrowser || "null"); } catch { /* optional sidecar */ }
      return core.withBrowser(catalog, descriptor);
    });
  }
  return catalogPromise;
}

/** Without the catalog the page stays as rendered: links work, script-only controls hide. */
export function catalogFailed(error) {
  console.warn("[sqlapp] catalog did not load; the page keeps its static list", error);
  document.querySelectorAll(".sa").forEach((el) => el.classList.add("sa-nocat"));
  const style = document.createElement("style");
  style.textContent = ".sa-nocat [data-js-only],.sa-nocat .sa-pcopy,.sa-nocat .sa-tmenu,.sa-nocat .sa-bcopy{display:none!important}.sa-nocat .sa-nojs-only{display:block!important}.sa-nocat .sa-pc-nojs{display:block!important}";
  document.head.appendChild(style);
}

export const isDesktop = () => window.matchMedia("(min-width: 768px)").matches;
export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------------------------------------
// Icons, the same shapes as _includes/sqlapp-icon.html

const PATHS = {
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>',
  warning: '<path d="M10.3 4.2 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/><path d="M12 9.5v4M12 17v.1"/>',
  vscode: '<path d="M16.5 3.5 21 5.6v12.8l-4.5 2.1L7 12Z"/><path d="M16.5 3.5v17M7 12 3.5 9.2 2.5 10v4l1 .8L7 12"/>',
  code: '<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>',
  external: '<path d="M7 17L17 7M9 7h8v8"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
};

export function icon(name, size = 16) {
  return `<svg class="sa-i sa-i-${name}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name] || ""}</svg>`;
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

// ---------------------------------------------------------------------------------------------
// Copy

function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

/** Copy text. Resolves true when it reached the clipboard. */
export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back below.
    }
  }
  return legacyCopy(text);
}

/**
 * Copy text that is still loading (the full prompt fetches its brief). Where the browser
 * supports it, the clipboard write starts inside the click, so the click still counts.
 * Resolves { ok, error } where error is set when the text itself could not be made.
 */
export async function copyLater(textPromise) {
  let error = null;
  textPromise.catch((e) => {
    error = e;
  });
  if (navigator.clipboard && window.isSecureContext && window.ClipboardItem && navigator.clipboard.write) {
    try {
      const blob = textPromise.then((t) => new Blob([t], { type: "text/plain" }));
      await navigator.clipboard.write([new window.ClipboardItem({ "text/plain": blob })]);
      return { ok: true, error: null };
    } catch {
      // Fall back below.
    }
  }
  try {
    const text = await textPromise;
    return { ok: await copyText(text), error: null };
  } catch (e) {
    return { ok: false, error: error || e };
  }
}

/** "Copied" with a check on a copy button for two seconds, then back. */
export function flashCopied(btn) {
  if (!btn) return;
  if (!btn.dataset.saHtml) btn.dataset.saHtml = btn.innerHTML;
  clearTimeout(btn._saFlash);
  const label = btn.querySelector("span");
  if (label) btn.innerHTML = `${icon("check", 14)}<span>Copied</span>`;
  else btn.innerHTML = icon("check", 14);
  btn.classList.add("is-done");
  btn._saFlash = setTimeout(() => {
    btn.innerHTML = btn.dataset.saHtml;
    btn.classList.remove("is-done");
  }, 2000);
}

// ---------------------------------------------------------------------------------------------
// Announcements and the toast

export function announce(message) {
  const live = document.getElementById("sa-live");
  if (!live) return;
  live.textContent = "";
  window.setTimeout(() => {
    live.textContent = message;
  }, 60);
}

let toastEl = null;
let toastTimer = 0;
/** A toast at the bottom center for five seconds, with at most one action ({ label, href }). */
export function toast(message, action) {
  if (toastEl) toastEl.remove();
  clearTimeout(toastTimer);
  const el = document.createElement("div");
  el.className = "sa-toast";
  el.setAttribute("role", "status");
  el.innerHTML = `<span style="display:flex;gap:8px;align-items:flex-start">${icon("check", 18)}<span>${esc(message)}</span></span>`;
  if (action) {
    const a = document.createElement("a");
    a.href = action.href;
    a.textContent = action.label;
    if (action.onClick) a.addEventListener("click", action.onClick);
    el.appendChild(a);
  }
  document.body.appendChild(el);
  toastEl = el;
  const arm = () => {
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      el.remove();
      if (toastEl === el) toastEl = null;
    }, 5000);
  };
  el.addEventListener("pointerenter", () => clearTimeout(toastTimer));
  el.addEventListener("pointerleave", arm);
  el.addEventListener("focusin", () => clearTimeout(toastTimer));
  el.addEventListener("focusout", arm);
  arm();
}

// ---------------------------------------------------------------------------------------------
// Telemetry: ids and enumerated values only, never prompt text or anything typed.

export function track(props) {
  try {
    if (typeof window.trackHubEvent === "function") window.trackHubEvent("site/action", props);
  } catch {
    // Telemetry never breaks the page.
  }
}

// ---------------------------------------------------------------------------------------------
// My agent (C10), kept in this browser only.

const AGENT_KEY = "sqlapp-agent";

export function getAgent(catalog) {
  let id = null;
  try {
    id = window.localStorage.getItem(AGENT_KEY);
  } catch {
    id = null;
  }
  return catalog.agents.some((a) => a.id === id) ? id : catalog.agents[0].id;
}

export function setAgent(id) {
  try {
    window.localStorage.setItem(AGENT_KEY, id);
  } catch {
    // The choice lasts for this page.
  }
  document.dispatchEvent(new CustomEvent("sa-agent", { detail: id }));
}

/** The telemetry harness id for an agent choice (the site's enumerated values). */
export function harnessId(id) {
  return { "copilot-vscode": "vscode-copilot", "copilot-cli": "copilot-cli", "claude-code": "claude", codex: "codex", cursor: "cursor" }[id] || "unknown";
}

export function agentOf(catalog, id) {
  return catalog.agents.find((a) => a.id === id) || catalog.agents[0];
}

/** Every [data-sa-agent] select shows and sets the same choice. */
export function bindAgentSelects(catalog) {
  const selects = [...document.querySelectorAll("select[data-sa-agent]")];
  const current = getAgent(catalog);
  selects.forEach((sel) => {
    sel.value = current;
    sel.addEventListener("change", () => {
      setAgent(sel.value);
      track({ action: "harnessSelected", actionLocation: "other", harnessId: harnessId(sel.value) });
    });
  });
  document.addEventListener("sa-agent", (e) => {
    selects.forEach((s) => {
      if (s.value !== e.detail) s.value = e.detail;
    });
  });
}

// ---------------------------------------------------------------------------------------------
// Prompt text with the values that came from options highlighted.

export function renderSegments(el, segments) {
  const frag = document.createDocumentFragment();
  for (const s of segments) {
    if (s.value) {
      const m = document.createElement("mark");
      m.textContent = s.text;
      frag.appendChild(m);
    } else {
      frag.appendChild(document.createTextNode(s.text));
    }
  }
  el.replaceChildren(frag);
}

/** "About 3,000 words". */
export function wordNote(text) {
  const n = (text.match(/\S+/g) || []).length;
  const rounded = n >= 1000 ? Math.round(n / 100) * 100 : Math.max(10, Math.round(n / 10) * 10);
  return `About ${rounded.toLocaleString("en-US")} words`;
}

// ---------------------------------------------------------------------------------------------
// Briefs, fetched as Markdown from this site.

const briefs = new Map();
export function fetchBrief(url) {
  if (!briefs.has(url)) {
    const p = fetch(url, { credentials: "same-origin" }).then((r) => {
      if (!r.ok) throw new Error(`brief ${r.status}`);
      return r.text();
    });
    p.catch(() => briefs.delete(url));
    briefs.set(url, p);
  }
  return briefs.get(url);
}

export function briefUrl(catalog, item) {
  return pageUrl(core.briefPath(catalog, item));
}

/** The full prompt for a template: options plus the whole brief. Rejects when the brief is not published. */
export function fullPrompt(catalog, item, options) {
  return fetchBrief(briefUrl(catalog, item)).then((briefText) => core.renderAppPrompt(catalog, item, options, { form: "full", host: "web", briefText }));
}

// ---------------------------------------------------------------------------------------------
// Menus: arrow keys move, Escape closes and returns focus, a click outside closes.

export function bindMenu(button, menu, opts = {}) {
  const items = () => [...menu.querySelectorAll('[role="menuitem"]')].filter((i) => !i.hidden);
  function outside(e) {
    if (!menu.contains(e.target) && !button.contains(e.target)) close(false);
  }
  function open() {
    if (opts.onOpen) opts.onOpen();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    const list = items();
    const first = list.find((i) => i.getAttribute("aria-disabled") !== "true") || list[0];
    if (first) first.focus();
    document.addEventListener("pointerdown", outside, true);
  }
  function close(returnFocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", outside, true);
    if (returnFocus) button.focus();
  }
  button.addEventListener("click", () => (menu.hidden ? open() : close()));
  button.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" && menu.hidden) {
      e.preventDefault();
      open();
    }
  });
  menu.addEventListener("keydown", (e) => {
    const list = items();
    const i = list.indexOf(document.activeElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(i + 1) % list.length].focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(i - 1 + list.length) % list.length].focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0].focus();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1].focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  });
  return { open, close };
}

/** Keep sticky bars under the site's top bar, whose height changes when it wraps. */
export function trackTopbar() {
  const bar = document.querySelector(".topbar");
  if (!bar) return;
  const set = () => document.body.style.setProperty("--sa-top", `${bar.offsetHeight}px`);
  set();
  if ("ResizeObserver" in window) new ResizeObserver(set).observe(bar);
}
