// Build a SQL app: the gallery (W1 to W3). The tiles are already on the page;
// this script filters, counts, sorts and reorders them through sqlapp-core.mjs,
// keeps the state in the address, and runs the idea box and the agent picker.
import {
  core, root, loadCatalog, catalogFailed, copyText, flashCopied, toast, announce, track, icon, esc,
  bindAgentSelects, trackTopbar, pageUrl, reducedMotion,
} from "./common.js";
import { enhanceTiles } from "./tiles.js";

let catalog;
try {
  catalog = await loadCatalog();
} catch (e) {
  catalogFailed(e);
}
if (catalog) init();

function init() {
  trackTopbar();
  bindAgentSelects(catalog);
  enhanceTiles(document, catalog);

  const grid = document.getElementById("sa-grid");
  const tiles = new Map([...grid.querySelectorAll(".sa-tile")].map((t) => [t.dataset.saTile, t]));
  const countEl = document.getElementById("sa-count");
  const emptyEl = document.getElementById("sa-empty");
  const startEl = document.getElementById("sa-start");
  const activeEl = document.getElementById("sa-active");
  const appsPanel = document.getElementById("sa-panel-apps");
  const blocksPanel = document.getElementById("sa-panel-blocks");
  const ctl = document.querySelector('[data-sa-ctl="apps"]');
  const pills = [...document.querySelectorAll("[data-sa-cat]")];
  const tabs = [...document.querySelectorAll("[data-sa-tab]")];
  const q = document.getElementById("sa-q");
  const qx = q.parentElement.querySelector(".sa-q-x");
  const sort = document.getElementById("sa-sort");
  const facetBtns = [...document.querySelectorAll("[data-sa-facet]")];
  const browser = document.getElementById("sa-browser");
  const any = document.querySelector("[data-sa-any]");
  const sheetBtn = document.querySelector("[data-sa-sheet]");

  const GROUPS = {
    for: ["for"],
    level: ["level"],
    stack: ["language", "framework"],
    sqlFeature: ["sqlFeature"],
    more: ["start", "runsOn", "deploysTo", "verifiedWith"],
  };
  const GROUP_LABEL = { for: "For", level: "Level", stack: "Stack", sqlFeature: "SQL feature", more: "More" };
  const facetDef = (id) => core.FACETS.find((f) => f.id === id);

  let state = core.decodeFilterState(catalog, location.search);
  let lastCount = -1;
  let searchTracked = false;

  appsPanel.setAttribute("role", "tabpanel");
  appsPanel.setAttribute("aria-labelledby", "sa-tab-apps");
  blocksPanel.setAttribute("role", "tabpanel");
  blocksPanel.setAttribute("aria-labelledby", "sa-tab-blocks");

  // -------------------------------------------------------------------------------------------
  // Render the whole state

  function groupCount(group) {
    return GROUPS[group].reduce((n, f) => n + ((state.facets[f] || []).length), 0);
  }

  function render(opts = {}) {
    const items = core.filterItems(catalog, state);
    const shown = new Set(items.map((i) => i.id));
    for (const [id, tile] of tiles) tile.hidden = !shown.has(id);
    for (const item of items) grid.appendChild(tiles.get(item.id));
    const n = items.length;
    countEl.textContent = core.plural(n, "template");
    grid.hidden = n === 0;
    emptyEl.hidden = n !== 0;
    startEl.hidden = !core.isUnfiltered(state);

    if (browser) {
      const on = !!state.facets.browser;
      browser.setAttribute("aria-pressed", String(on));
      browser.querySelector(".sa-n").textContent = core.facetCounts(catalog, state).browser.preview ?? 0;
      emptyEl.querySelector("[data-sa-none]").textContent = on
        ? "No templates run in the browser for these filters." : "No templates match those filters.";
      any.hidden = !on;
    }
    const cats = core.categoryCounts(catalog, state);
    for (const p of pills) {
      const id = p.dataset.saCat;
      const on = (state.category || "all") === id;
      p.setAttribute("aria-pressed", String(on));
      p.tabIndex = on ? 0 : -1;
      p.querySelector(".sa-n").textContent = cats[id] ?? 0;
      p.classList.toggle("is-zero", !cats[id]);
    }

    for (const b of facetBtns) {
      const k = groupCount(b.dataset.saFacet);
      b.querySelector(".sa-fc").textContent = k ? `(${k})` : "";
      b.classList.toggle("is-on", k > 0);
      b.setAttribute("aria-label", k ? `${GROUP_LABEL[b.dataset.saFacet]}, ${k} selected` : GROUP_LABEL[b.dataset.saFacet]);
    }
    const all = core.activeFilterCount(state);
    sheetBtn.querySelector(".sa-fc").textContent = all ? `(${all})` : "";
    sheetBtn.classList.toggle("is-on", all > 0);

    renderChips();
    renderTabs();
    if (q.value !== state.q) q.value = state.q;
    qx.hidden = !q.value;
    sort.value = state.sort;

    const query = core.encodeFilterState(state);
    const url = location.pathname + (query ? `?${query}` : "") + location.hash;
    if (url !== location.pathname + location.search + location.hash) {
      if (opts.push) history.pushState(null, "", url);
      else history.replaceState(history.state, "", url);
    }

    if (opts.announce && n !== lastCount) announce(core.plural(n, "template"));
    lastCount = n;
    if (openPop) openPop.update();
    if (sheet && sheet.open) sheet.update();
  }

  function renderChips() {
    const chips = core.activeChips(catalog, state);
    activeEl.hidden = chips.length === 0;
    activeEl.replaceChildren();
    if (!chips.length) return;
    for (const c of chips) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sa-fchip";
      b.innerHTML = `<span>${esc(c.label)}</span>${icon("x", 14)}`;
      b.setAttribute("aria-label", `Remove filter ${c.label}`);
      b.addEventListener("click", () => {
        const idx = [...activeEl.querySelectorAll(".sa-fchip")].indexOf(b);
        toggleValue(c.facet, c.value, false);
        render({ announce: true });
        const rest = activeEl.querySelectorAll(".sa-fchip");
        (rest[Math.min(idx, rest.length - 1)] || q).focus();
      });
      activeEl.appendChild(b);
    }
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "sa-link";
    clear.textContent = "Clear filters";
    clear.addEventListener("click", () => {
      clearFilters();
      q.focus();
    });
    activeEl.appendChild(clear);
  }

  function renderTabs() {
    const blocks = state.tab === "blocks";
    for (const t of tabs) {
      const on = t.dataset.saTab === (blocks ? "blocks" : "apps");
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    }
    appsPanel.hidden = blocks;
    blocksPanel.classList.toggle("is-on", blocks);
    ctl.hidden = blocks;
  }

  function toggleValue(facet, value, on) {
    const list = new Set(state.facets[facet] || []);
    if (on) list.add(value);
    else list.delete(value);
    if (list.size) state.facets[facet] = [...list];
    else delete state.facets[facet];
  }

  browser?.addEventListener("click", () => {
    toggleValue("browser", "preview", !state.facets.browser);
    render({ announce: true, push: true });
    track({ action: "pathSelected", actionLocation: "other", pathId: "sqlapp-filter-browser" });
  });
  any?.addEventListener("click", () => {
    toggleValue("browser", "preview", false);
    render({ announce: true, push: true });
    browser.focus();
  });
  window.addEventListener("popstate", () => {
    state = core.decodeFilterState(catalog, location.search);
    render({ announce: true });
  });
  root.addEventListener("click", (event) => {
    const target = event.target.closest("a[data-sa-workspace], .sa-tlink, .sa-details");
    if (target?.closest(".sa-tile")?.id) {
      history.replaceState({ tile: target.closest(".sa-tile").id, action: target.dataset.saWorkspace ? "workspace" : "details" }, "");
    }
  });
  function restoreTileFocus() {
    const tile = document.getElementById(history.state?.tile);
    if (tile && !tile.hidden) tile.querySelector(history.state.action === "workspace" ? "[data-sa-workspace]" : ".sa-tlink")?.focus({ preventScroll: true });
  }
  window.addEventListener("pageshow", () => requestAnimationFrame(restoreTileFocus));

  function clearFilters() {
    state.facets = {};
    state.q = "";
    render({ announce: true });
  }

  // -------------------------------------------------------------------------------------------
  // Tabs, pills, search, sort

  tabs.forEach((t, i) => {
    t.addEventListener("click", () => {
      state.tab = t.dataset.saTab;
      render();
    });
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const next = tabs[(i + d + tabs.length) % tabs.length];
      state.tab = next.dataset.saTab;
      render();
      next.focus();
    });
  });

  pills.forEach((p, i) => {
    p.addEventListener("click", () => {
      state.category = p.dataset.saCat;
      track({ action: "pathSelected", actionLocation: "other", pathId: "sqlapp-filter-" + "category" });
      render({ announce: true });
      p.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    });
    p.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const next = pills[(i + d + pills.length) % pills.length];
      next.click();
      next.focus();
    });
  });

  let qTimer = 0;
  q.addEventListener("input", () => {
    state.q = q.value;
    qx.hidden = !q.value;
    if (!searchTracked && q.value) {
      searchTracked = true;
      track({ action: "pathSelected", actionLocation: "other", pathId: "sqlapp-filter-" + "search" });
    }
    clearTimeout(qTimer);
    qTimer = window.setTimeout(() => render({ announce: true }), 120);
  });
  qx.addEventListener("click", () => {
    state.q = "";
    render({ announce: true });
    q.focus();
  });
  sort.addEventListener("change", () => {
    state.sort = sort.value;
    track({ action: "pathSelected", actionLocation: "other", pathId: "sqlapp-filter-" + "sort" });
    render();
  });
  document.querySelectorAll("[data-sa-clear]").forEach((b) => b.addEventListener("click", () => {
    clearFilters();
    q.focus();
  }));

  // -------------------------------------------------------------------------------------------
  // Facet rows, shared by the popovers and the phone's filter sheet

  function rowsFor(container, facetIds, onChange) {
    const rows = [];
    for (const fid of facetIds) {
      if (facetIds.length > 1) {
        const g = document.createElement("p");
        g.className = "sa-pop-g";
        g.textContent = facetDef(fid).label;
        container.appendChild(g);
      }
      for (const v of core.facetValues(catalog, fid)) {
        const label = document.createElement("label");
        label.className = "sa-row";
        label.innerHTML = `<input type="checkbox"><span>${esc(v.label)}</span><span class="sa-rc"></span>`;
        const input = label.querySelector("input");
        input.addEventListener("change", () => {
          toggleValue(fid, v.id, input.checked);
          if (input.checked) track({ action: "pathSelected", actionLocation: "other", pathId: "sqlapp-filter-" + fid });
          render({ announce: true });
          if (onChange) onChange();
        });
        container.appendChild(label);
        rows.push({ fid, v, label, input });
      }
    }
    function update() {
      const counts = core.facetCounts(catalog, state);
      for (const r of rows) {
        const n = counts[r.fid][r.v.id] || 0;
        const checked = (state.facets[r.fid] || []).includes(r.v.id);
        r.input.checked = checked;
        r.input.disabled = n === 0 && !checked;
        r.label.classList.toggle("is-off", r.input.disabled);
        r.label.querySelector(".sa-rc").textContent = n;
        r.input.setAttribute("aria-label", `${r.v.label}, ${core.plural(n, "template")}`);
      }
    }
    update();
    return { rows, update };
  }

  function arrowNav(container, e) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const inputs = [...container.querySelectorAll('input[type="checkbox"]:not(:disabled)')];
    const i = inputs.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    const next = inputs[(i + (e.key === "ArrowDown" ? 1 : -1) + inputs.length) % inputs.length];
    next.focus();
  }

  // -------------------------------------------------------------------------------------------
  // Facet popovers (C5)

  let openPop = null;
  function openFacet(btn) {
    const key = btn.dataset.saFacet;
    if (openPop && openPop.key === key) {
      openPop.close(true);
      return;
    }
    if (openPop) openPop.close(false);
    const host = btn.parentElement;
    const pop = document.createElement("div");
    pop.className = "sa-pop";
    pop.id = `sa-pop-${key}`;
    pop.setAttribute("role", "dialog");
    pop.setAttribute("aria-label", `${GROUP_LABEL[key]} filters`);
    pop.innerHTML = '<div class="sa-pop-body"></div><div class="sa-pop-foot"><button class="sa-link" type="button" data-pop-clear>Clear</button><button class="sa-btn sa-btn-s" type="button" data-pop-done>Done</button></div>';
    const body = pop.querySelector(".sa-pop-body");
    const set = rowsFor(body, GROUPS[key]);
    host.appendChild(pop);
    btn.setAttribute("aria-expanded", "true");
    btn.setAttribute("aria-controls", pop.id);
    // Under its button, kept inside the window.
    const hostBox = host.getBoundingClientRect();
    const btnBox = btn.getBoundingClientRect();
    let left = btnBox.left - hostBox.left;
    const maxLeft = window.innerWidth - 16 - pop.offsetWidth - hostBox.left;
    left = Math.max(-hostBox.left + 16, Math.min(left, maxLeft));
    pop.style.left = `${left}px`;
    pop.style.top = `${btnBox.bottom - hostBox.top + 6}px`;
    pop.style.maxHeight = `${Math.max(240, window.innerHeight - btnBox.bottom - 22)}px`;

    function outside(e) {
      if (!pop.contains(e.target) && !btn.contains(e.target)) close(false);
    }
    function close(returnFocus) {
      pop.remove();
      btn.setAttribute("aria-expanded", "false");
      btn.removeAttribute("aria-controls");
      document.removeEventListener("pointerdown", outside, true);
      if (openPop && openPop.key === key) openPop = null;
      if (returnFocus) btn.focus();
    }
    pop.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      } else arrowNav(pop, e);
    });
    pop.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !pop.contains(e.relatedTarget) && e.relatedTarget !== btn) close(false);
    });
    pop.querySelector("[data-pop-done]").addEventListener("click", () => close(true));
    pop.querySelector("[data-pop-clear]").addEventListener("click", () => {
      for (const f of GROUPS[key]) delete state.facets[f];
      render({ announce: true });
    });
    document.addEventListener("pointerdown", outside, true);
    openPop = { key, close, update: set.update };
    const first = pop.querySelector('input[type="checkbox"]:not(:disabled)');
    if (first) first.focus();
  }
  facetBtns.forEach((b) => b.addEventListener("click", () => openFacet(b)));
  window.addEventListener("resize", () => {
    if (openPop) openPop.close(false);
  });

  // -------------------------------------------------------------------------------------------
  // Filter sheet on a phone (W3b)

  let sheet = null;
  function buildSheet() {
    const d = document.createElement("dialog");
    d.className = "sa-sheet sa";
    d.setAttribute("aria-labelledby", "sa-sheet-h");
    d.innerHTML = `<div class="sa-sheet-head"><h2 id="sa-sheet-h">Filters</h2><button class="sa-x" type="button" aria-label="Close">${icon("x", 18)}</button></div><div class="sa-sheet-body"></div><div class="sa-sheet-foot"><button class="sa-btn sa-btn-s" type="button" data-sheet-clear>Clear</button><button class="sa-btn sa-btn-p" type="button" data-sheet-show></button></div>`;
    const body = d.querySelector(".sa-sheet-body");
    const sections = [
      ["For", ["for"]], ["Level", ["level"]], ["Stack", ["language", "framework"]], ["SQL feature", ["sqlFeature"]],
      ["Start with", ["start"]], ["Runs on", ["runsOn"]], ["Deploys to", ["deploysTo"]], ["Verified with", ["verifiedWith"]],
    ];
    if (browser) sections.unshift(["Browser", ["browser"]]);
    const updaters = [];
    for (const [label, ids] of sections) {
      const acc = document.createElement("details");
      acc.className = "sa-acc";
      acc.innerHTML = `<summary><span>${esc(label)}<span class="sa-fc"></span></span>${icon("chevron", 16)}</summary>`;
      const set = rowsFor(acc, ids);
      const fc = acc.querySelector(".sa-fc");
      updaters.push(() => {
        set.update();
        const k = ids.reduce((n, f) => n + ((state.facets[f] || []).length), 0);
        fc.textContent = k ? `(${k})` : "";
      });
      body.appendChild(acc);
    }
    const show = d.querySelector("[data-sheet-show]");
    d.update = () => {
      updaters.forEach((u) => u());
      show.textContent = `Show ${core.plural(core.filterItems(catalog, state).length, "template")}`;
    };
    d.querySelector(".sa-x").addEventListener("click", () => d.close());
    show.addEventListener("click", () => d.close());
    d.querySelector("[data-sheet-clear]").addEventListener("click", () => {
      state.facets = {};
      render({ announce: true });
    });
    d.addEventListener("keydown", (e) => arrowNav(d, e));
    d.addEventListener("close", () => {
      document.body.classList.remove("sa-noscroll");
      sheetBtn.focus();
    });
    d.addEventListener("click", (e) => {
      if (e.target === d) d.close();
    });
    document.body.appendChild(d);
    return d;
  }
  sheetBtn.addEventListener("click", () => {
    if (!sheet) sheet = buildSheet();
    sheet.update();
    sheet.showModal();
    document.body.classList.add("sa-noscroll");
    const first = sheet.querySelector("summary");
    if (first) first.focus();
  });

  // -------------------------------------------------------------------------------------------
  // Building blocks: Copy

  document.querySelectorAll("[data-sa-bcopy]").forEach((b) => {
    b.addEventListener("click", async () => {
      const block = core.getBlock(catalog, b.dataset.saBcopy);
      if (!block) return;
      const ok = await copyText(core.renderBlockPrompt(catalog, block, { host: "web" }).text);
      if (ok) {
        flashCopied(b);
        toast("Prompt copied. Paste it into your coding agent in your app's folder.", { label: "More prompts", href: pageUrl("prompts/") });
      } else {
        toast("Copy did not work in this browser. Open the prompt library to select a prompt.", { label: "Open", href: pageUrl("prompts/") });
      }
    });
  });

  // -------------------------------------------------------------------------------------------
  // The sticky bar's shadow once it sticks

  const bar = document.getElementById("sa-bar");
  if ("IntersectionObserver" in window) {
    const sentinel = document.createElement("div");
    sentinel.style.height = "1px";
    sentinel.setAttribute("aria-hidden", "true");
    bar.before(sentinel);
    new IntersectionObserver(([e]) => bar.classList.toggle("is-stuck", !e.isIntersecting), { rootMargin: "-80px 0px 0px 0px" }).observe(sentinel);
  }

  // -------------------------------------------------------------------------------------------
  // Idea box (C9)

  const ta = document.getElementById("sa-idea-text");
  const ideaCopy = document.getElementById("sa-idea-copy");
  const ideaCode = document.getElementById("sa-idea-vscode");
  const hint = document.getElementById("sa-idea-hint");
  const counter = document.getElementById("sa-idea-count");
  const closest = document.getElementById("sa-closest");
  const min = catalog.ideas.minLength;
  const max = catalog.ideas.maxLength;
  const HINT_IDLE = hint.textContent;
  const find = document.getElementById("sa-find");
  const HINT_READY = find
    ? "Your idea stays on this page. Copy it to paste into the workspace."
    : "Your coding agent proposes the screens and tables first and waits for your OK.";

  function ideaReady() {
    return ta.value.trim().length >= min;
  }
  const match = document.getElementById("sa-match");
  const descriptor = JSON.parse(root.dataset.saBrowser || "null");
  const board = core.getItem(catalog, "task-board");
  const boardUrl = board && core.workspaceLink(root.dataset.saOrigin, descriptor, board.id);
  function wantsLoans() {
    const text = ta.value;
    return !!boardUrl && /\b(equipment|tools?|devices?|laptops?|cameras?|projectors?)\b/i.test(text)
      && /\b(loans?|loaning|loaned|borrow(?:ed|ing|ers?)?|lend(?:ing)?|check(?:ed|ing)?[ -]?out|return(?:s|ed|ing)?)\b/i.test(text)
      && !/\b(financ(?:e|ing)|interest|payment|mortgage)\b/i.test(text);
  }
  function matchesForIdea() {
    const text = ta.value.trim();
    if (text.length < 3) return [];
    const hits = core.closestTemplates(catalog, text, 3);
    // The checked-in loan example is available only on this browser variant.
    // Keep the VS Code catalog, other gallery matches and idea text untouched.
    if (!find || !wantsLoans()) return hits;
    return [board, ...hits.filter((h) => h.id !== board.id)].slice(0, 3);
  }
  function selectMatch(hits, selected, focus) {
    const hit = hits[selected];
    if (!hit) {
      match.hidden = true;
      closest.textContent = "No close match yet. Try a few words about the app you need.";
      closest.hidden = false;
      if (focus) closest.focus();
      return;
    }
    closest.hidden = false;
    closest.innerHTML = `<b>Closest templates</b> ${hits.map((h, i) => `<button type="button" class="sa-chip sa-chip-o" aria-pressed="${i === selected}"><span class="sa-chip-check" aria-hidden="true">${icon("check", 14)}</span>${esc(h.title)}</button>`).join(" ")}`;
    const choices = [...closest.querySelectorAll("button")];
    choices.forEach((button, i) => button.addEventListener("click", () => selectMatch(hits, i, true)));
    const link = core.workspaceLink(root.dataset.saOrigin, descriptor, hit.id, "agent");
    match.innerHTML = `<a class="sa-link" href="${esc(pageUrl(`templates/${hit.id}/`))}">View ${esc(hit.title)}</a>`;
    if (link) {
      const loans = hit === board && wantsLoans();
      if (loans) {
        match.innerHTML += `<a class="sa-btn sa-btn-p" referrerpolicy="no-referrer" href="${esc(boardUrl)}#equipment-loans">Try equipment loans</a>`;
      }
      const action = loans ? "sa-btn-s" : "sa-btn-p";
      const agent = loans ? link + "#equipment-loans" : link;
      match.innerHTML += `<a class="sa-btn ${action}" referrerpolicy="no-referrer" href="${esc(agent)}">Build with an agent</a>`;
      if (loans) {
        match.innerHTML += "<small>Track each loan as a task with a borrower and due date. The board cannot prevent double booking.</small>";
      }
    } else {
      const blank = document.getElementById("sa-blank-brief");
      if (blank && /^[a-z0-9-]+$/.test(hit.id)) {
        const project = new URL(blank.href);
        if (project.origin === root.dataset.saOrigin) {
          project.searchParams.set("template", hit.id);
          match.innerHTML += `<a class="sa-btn sa-btn-p" referrerpolicy="no-referrer" href="${esc(project.href)}">Build on GitHub</a><small>Review a brief for this template, then build it with an agent or Codespaces.</small>`;
        }
      }
    }
    const lastAction = match.querySelector("a.sa-btn:last-of-type");
    if (lastAction) {
      const copy = document.createElement("button");
      copy.type = "button";
      copy.className = "sa-btn sa-btn-s";
      copy.innerHTML = "<span>Copy my idea</span>";
      copy.addEventListener("click", async () => {
        if (await copyText(ta.value.trim())) {
          flashCopied(copy);
          toast("Idea copied. Paste it into the workspace and review it before sharing.");
        } else {
          ta.focus();
          ta.select();
          announce("Your idea is selected. Use your device’s Copy command.");
        }
      });
      lastAction.after(copy);
    }
    match.hidden = false;
    if (focus) choices[selected].focus();
  }
  find?.addEventListener("click", () => {
    clearTimeout(closestTimer);
    selectMatch(matchesForIdea(), 0, true);
  });
  let closestTimer = 0;
  function onIdea() {
    ta.style.height = "auto";
    ta.style.height = `${Math.min(ta.scrollHeight, 112)}px`;
    const len = ta.value.length;
    const ready = ideaReady();
    ideaCopy.setAttribute("aria-disabled", String(!ready));
    ideaCode.setAttribute("aria-disabled", String(!ready));
    hint.textContent = ready ? HINT_READY : HINT_IDLE;
    counter.hidden = len < 400;
    counter.textContent = `${len} of ${max}`;
    counter.classList.toggle("is-near", len >= max - 20);
    clearTimeout(closestTimer);
    closestTimer = window.setTimeout(() => {
      const hits = matchesForIdea();
      if (find && hits.length) return selectMatch(hits, 0, false);
      if (match) match.hidden = true;
      closest.hidden = hits.length === 0;
      closest.innerHTML = hits.length
        ? `<b>Closest templates:</b>${hits.map((h, i) => `<a href="${esc(pageUrl(`templates/${h.id}/`))}">${esc(h.title)}</a>${i < hits.length - 1 ? "," : ""}`).join("")}`
        : "";
    }, 150);
  }
  ta.addEventListener("input", onIdea);
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      ideaCopy.click();
    }
  });
  document.querySelectorAll("[data-sa-idea]").forEach((b) => b.addEventListener("click", () => {
    ta.value = b.dataset.saIdea;
    onIdea();
    ta.focus();
  }));
  const surprise = document.querySelector("[data-sa-surprise]");
  surprise.addEventListener("click", () => {
    let next = ta.value;
    for (let i = 0; i < 8 && next === ta.value; i++) next = core.surpriseIdea(catalog, Math.floor(Math.random() * 1000));
    ta.value = next;
    onIdea();
    ta.focus();
  });

  function ideaPrompt() {
    return core.renderIdeaPrompt(catalog, ta.value, { host: "web", database: "local" }).text;
  }
  function notReady() {
    announce(HINT_IDLE);
    ta.focus();
  }
  ideaCopy.addEventListener("click", async () => {
    if (!ideaReady()) return notReady();
    const ok = await copyText(ideaPrompt());
    if (ok) {
      flashCopied(ideaCopy);
      track({ action: "copyPrompt", actionLocation: "hero", scenario: "idea" });
      toast("Prompt copied. Paste it into your coding agent in an empty folder.", { label: "What next", href: pageUrl("prompts/") });
    } else {
      toast("Copy did not work in this browser. Select your text and try again in another browser.");
    }
  });
  ideaCode.addEventListener("click", async () => {
    if (!ideaReady()) return notReady();
    const ok = await copyText(ideaPrompt());
    track({ action: "outboundClicked", destinationId: "sqlapp-vscode-idea", destinationType: "other", scenario: "idea" });
    window.open(`https://vscode.dev/redirect?url=${encodeURIComponent("vscode://ms-mssql.mssql/quickstart?src=hub")}`, "_blank", "noopener");
    toast(ok ? "Prompt copied. When VS Code opens, paste it into the chat in agent mode." : "VS Code is opening. Copy did not work in this browser, so type your idea there.");
  });

  document.querySelectorAll("[data-sa-to-idea]").forEach((a) => a.addEventListener("click", (e) => {
    e.preventDefault();
    document.getElementById("idea").scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
    ta.focus({ preventScroll: true });
  }));

  render();
  // With a cold catalog load, pageshow may have already fired.
  requestAnimationFrame(restoreTileFocus);
}
