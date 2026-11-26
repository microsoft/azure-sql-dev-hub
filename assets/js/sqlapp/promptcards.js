// Build a SQL app: prompt cards (C16, W9). A compact card's title expands it
// in place: its inputs, a live preview with the typed values highlighted, and
// Copy, which waits until the required inputs are filled and says why.
import { core, copyText, flashCopied, announce, track, renderSegments, esc } from "./common.js";

let uid = 0;

function field(input, tables) {
  const id = `sa-in-${++uid}`;
  const wrap = document.createElement("div");
  wrap.className = "sa-field";
  const label = `<label class="sa-label" for="${id}">${esc(input.label)}${input.required ? "" : ' <span class="sa-help">(optional)</span>'}</label>`;
  let control;
  if (input.type === "choice") {
    control = `<select id="${id}">${(input.options || []).map((o) => `<option${o === input.example ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  } else if (input.type === "longtext") {
    wrap.classList.add("is-wide");
    control = `<textarea id="${id}" rows="${input.id === "error" ? 5 : 2}" placeholder="${esc(input.example)}"${input.maxLength ? ` maxlength="${input.maxLength}"` : ""}></textarea>`;
  } else {
    const list = input.type === "table" && tables.length ? ` list="${id}-list"` : "";
    control = `<input class="sa-input" id="${id}" type="text" placeholder="${esc(input.example)}"${input.maxLength ? ` maxlength="${input.maxLength}"` : ' maxlength="200"'}${list} autocomplete="off">`;
    if (list) control += `<datalist id="${id}-list">${tables.map((t) => `<option value="${esc(t)}">`).join("")}</datalist>`;
  }
  wrap.innerHTML = label + control;
  return wrap;
}

export function enhancePromptCards(scope, catalog, ctx = {}) {
  const cards = [];
  scope.querySelectorAll(".sa-pcard").forEach((card) => {
    const p = core.getPrompt(catalog, card.dataset.saPrompt);
    if (!p) return;
    const tables = ctx.tables || (card.closest("[data-sa-tables]") ? card.closest("[data-sa-tables]").dataset.saTables.split(",").filter(Boolean) : []);
    const bodyId = `${card.id}-body`;
    const span = card.querySelector(".sa-pc-title span");
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "sa-pc-toggle";
    toggle.textContent = p.title;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-controls", bodyId);
    span.replaceWith(toggle);

    const compactCopy = card.querySelector(".sa-pc-copy");
    compactCopy.hidden = false;
    const required = (p.inputs || []).some((i) => i.required);
    if (required) compactCopy.setAttribute("aria-label", `Fill in and copy ${p.title}`);

    const values = {};
    for (const input of p.inputs || []) if (input.type === "choice") values[input.id] = input.example;
    let body = null;
    let pre = null;
    let copyBtn = null;
    let reason = null;
    let rendered = null;

    function render() {
      rendered = core.renderPrompt(catalog, p, values, { host: "web" });
      renderSegments(pre, rendered.segments);
      const missing = rendered.missing;
      copyBtn.setAttribute("aria-disabled", String(missing.length > 0));
      reason.textContent = missing.length ? core.missingInputsMessage(p, missing) : "";
    }

    async function copy(btn) {
      const r = rendered || core.renderPrompt(catalog, p, values, { host: "web" });
      if (r.missing.length) {
        const msg = core.missingInputsMessage(p, r.missing);
        announce(msg);
        const first = body && body.querySelectorAll("input, textarea, select")[(p.inputs || []).findIndex((i) => i.id === r.missing[0])];
        if (first) first.focus();
        return;
      }
      const ok = await copyText(r.text);
      if (ok) {
        flashCopied(btn);
        announce("Prompt copied");
        track({ action: "contentCopied", actionLocation: ctx.location || "sqlapp-prompt-card", contentId: p.id, contentType: "prompt", ...(ctx.scenario ? { scenario: ctx.scenario } : {}) });
      } else {
        announce("Copy did not work in this browser. Select the prompt text and copy it.");
        if (!body || body.hidden) setOpen(true);
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        pre.focus();
      }
    }

    function build() {
      body = document.createElement("div");
      body.className = "sa-pc-body";
      body.id = bodyId;
      const inputs = document.createElement("div");
      inputs.className = "sa-pc-inputs";
      (p.inputs || []).forEach((input) => {
        const f = field(input, tables);
        const control = f.querySelector("input, textarea, select");
        control.addEventListener("input", () => {
          values[input.id] = control.value;
          render();
        });
        inputs.appendChild(f);
      });
      if ((p.inputs || []).length) body.appendChild(inputs);
      pre = document.createElement("pre");
      pre.className = "sa-pc-pre sa-pc-preview";
      pre.tabIndex = 0;
      pre.setAttribute("aria-label", `${p.title} prompt`);
      body.appendChild(pre);
      const act = document.createElement("div");
      act.className = "sa-pc-act";
      reason = document.createElement("p");
      reason.className = "sa-help";
      reason.id = `${card.id}-why`;
      copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "sa-btn sa-btn-p";
      copyBtn.innerHTML = '<svg class="sa-i" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg><span>Copy</span>';
      copyBtn.setAttribute("aria-describedby", reason.id);
      copyBtn.addEventListener("click", () => copy(copyBtn));
      const close = document.createElement("button");
      close.type = "button";
      close.className = "sa-link sa-pc-close";
      close.textContent = "Close";
      close.addEventListener("click", () => setOpen(false, true));
      act.append(reason, close, copyBtn);
      body.appendChild(act);
      body.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          setOpen(false, true);
        }
      });
      card.appendChild(body);
      render();
    }

    function setOpen(open, focusToggle) {
      if (open && !body) build();
      if (body) body.hidden = !open;
      card.classList.toggle("is-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      if (!open && focusToggle) toggle.focus();
    }

    toggle.addEventListener("click", () => setOpen(!card.classList.contains("is-open")));
    compactCopy.addEventListener("click", () => {
      if (required) {
        setOpen(true);
        const first = body.querySelector("input, textarea, select");
        if (first) first.focus();
      } else {
        copy(compactCopy);
      }
    });
    cards.push({ card, prompt: p, open: setOpen });
  });
  return cards;
}
