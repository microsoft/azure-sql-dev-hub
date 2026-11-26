// Build a SQL app: the prompt library (W8, W9). Cards expand in place with
// their inputs; search filters across every stage through the core, and the
// stage list follows the section in view.
import { core, loadCatalog, catalogFailed, announce, trackTopbar } from "./common.js";
import { enhancePromptCards } from "./promptcards.js";

let catalog;
try {
  catalog = await loadCatalog();
} catch (e) {
  catalogFailed(e);
}
if (catalog) init();

function init() {
  trackTopbar();
  enhancePromptCards(document.querySelector(".sa-plib-main"), catalog, { location: "other" });

  const q = document.getElementById("sa-pq");
  const qx = q.parentElement.querySelector(".sa-q-x");
  const empty = document.getElementById("sa-pempty");
  const sections = [...document.querySelectorAll("[data-sa-stage]")];
  const links = [...document.querySelectorAll("[data-sa-stage-link]")];
  let last = -1;

  function filter(opts = {}) {
    const groups = core.groupedPrompts(catalog, q.value);
    const ids = new Set(groups.flatMap((g) => g.prompts.map((p) => p.id)));
    const perStage = Object.fromEntries(groups.map((g) => [g.stage.id, g.prompts.length]));
    document.querySelectorAll(".sa-pcard").forEach((card) => {
      card.hidden = !ids.has(card.dataset.saPrompt);
    });
    sections.forEach((s) => {
      s.hidden = !perStage[s.dataset.saStage];
    });
    links.forEach((a) => {
      const n = perStage[a.dataset.saStageLink] || 0;
      a.querySelector(".sa-n").textContent = n;
      a.classList.toggle("is-zero", n === 0);
    });
    empty.hidden = ids.size > 0;
    qx.hidden = !q.value;
    if (opts.announce && ids.size !== last) announce(core.plural(ids.size, "prompt"));
    last = ids.size;
  }
  let timer = 0;
  q.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => filter({ announce: true }), 120);
  });
  const clear = () => {
    q.value = "";
    filter({ announce: true });
    q.focus();
  };
  qx.addEventListener("click", clear);
  document.querySelector("[data-sa-pclear]").addEventListener("click", clear);

  // The stage in view is marked in the list.
  if ("IntersectionObserver" in window) {
    const seen = new Map();
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => seen.set(e.target.dataset.saStage, e.isIntersecting ? e.boundingClientRect.top : null));
      const visible = sections.filter((s) => !s.hidden && seen.get(s.dataset.saStage) != null);
      const current = visible.length ? visible[0].dataset.saStage : null;
      if (!current) return;
      links.forEach((a) => {
        const on = a.dataset.saStageLink === current;
        if (on) a.setAttribute("aria-current", "true");
        else a.removeAttribute("aria-current");
        if (on && a.parentElement.parentElement.scrollWidth > a.parentElement.parentElement.clientWidth) {
          a.parentElement.parentElement.scrollTo({ left: a.offsetLeft - 16, behavior: "auto" });
        }
      });
    }, { rootMargin: "-120px 0px -55% 0px" });
    sections.forEach((s) => io.observe(s));
  }
  filter();
}
