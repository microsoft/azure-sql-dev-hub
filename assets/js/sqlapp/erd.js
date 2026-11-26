// Build a SQL app: the Data model diagram on a template's page. Boxes for
// tables, lines for relationships, no columns. Each relation [a, b] means a
// row in a has many rows in b. Tables are laid out in layers (a table sits one
// layer after the tables it belongs to), left to right when the column has
// room and top to bottom when it does not. The list under the diagram stays as
// its text equivalent for screen readers.

const NS = "http://www.w3.org/2000/svg";

function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
  if (parent) parent.appendChild(n);
  return n;
}

/** Layers by longest path from the tables that belong to nothing, ordered to cross fewer lines. */
export function layoutLayers(model) {
  const ents = model.entities || [];
  const rels = (model.relations || []).filter(([a, b]) => ents.includes(a) && ents.includes(b) && a !== b);
  const parents = new Map(ents.map((e) => [e, []]));
  rels.forEach(([p, c]) => parents.get(c).push(p));
  const layer = new Map();
  const visit = (e, seen) => {
    if (layer.has(e)) return layer.get(e);
    if (seen.has(e)) return 0;
    seen.add(e);
    const ps = parents.get(e);
    const l = ps.length ? Math.max(...ps.map((p) => visit(p, seen) + 1)) : 0;
    layer.set(e, l);
    return l;
  };
  ents.forEach((e) => visit(e, new Set()));
  const count = Math.max(0, ...layer.values()) + 1;
  const layers = Array.from({ length: count }, () => []);
  // Tables that take part in no relation go last in the first layer.
  const linked = new Set(rels.flat());
  ents.filter((e) => linked.has(e)).forEach((e) => layers[layer.get(e)].push(e));
  ents.filter((e) => !linked.has(e)).forEach((e) => layers[0].push(e));
  for (let i = 1; i < layers.length; i++) {
    const prev = layers[i - 1];
    const bary = (e) => {
      const ps = parents.get(e).map((p) => prev.indexOf(p)).filter((x) => x >= 0);
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : prev.length;
    };
    layers[i].sort((a, b) => bary(a) - bary(b));
  }
  return { layers, rels };
}

export function drawErd(container, model) {
  const { layers, rels } = layoutLayers(model);
  if (!layers.length || !layers[0].length) return;
  const longest = Math.max(...(model.entities || []).map((e) => e.length));
  const boxW = Math.max(112, Math.round(longest * 7.6 + 36));
  const boxH = 40;
  const deepest = Math.max(...layers.map((l) => l.length));

  function render() {
    const avail = Math.max(240, container.parentElement.clientWidth - 34);
    const gapX = 76;
    const horizontal = layers.length * boxW + (layers.length - 1) * gapX <= avail || layers.length === 1;
    const pos = new Map();
    let width;
    let height;
    if (horizontal) {
      const gapY = 18;
      height = deepest * boxH + (deepest - 1) * gapY;
      width = layers.length * boxW + (layers.length - 1) * gapX;
      if (layers.length === 1) {
        // One layer: lay the tables out in rows that fit.
        const perRow = Math.max(1, Math.floor((avail + gapX / 2) / (boxW + 24)));
        const rows = Math.ceil(layers[0].length / perRow);
        width = Math.min(layers[0].length, perRow) * (boxW + 24) - 24;
        height = rows * boxH + (rows - 1) * gapY;
        layers[0].forEach((e, i) => pos.set(e, { x: (i % perRow) * (boxW + 24), y: Math.floor(i / perRow) * (boxH + gapY) }));
      } else {
        layers.forEach((col, li) => {
          const colH = col.length * boxH + (col.length - 1) * gapY;
          const top = (height - colH) / 2;
          col.forEach((e, i) => pos.set(e, { x: li * (boxW + gapX), y: top + i * (boxH + gapY) }));
        });
      }
    } else {
      const gapY = 52;
      const gapRow = 16;
      const widest = Math.max(...layers.map((l) => l.length));
      const w = Math.min(boxW, Math.floor((avail - (widest - 1) * gapRow) / widest));
      width = widest * w + (widest - 1) * gapRow;
      height = layers.length * boxH + (layers.length - 1) * gapY;
      layers.forEach((row, li) => {
        const rowW = row.length * w + (row.length - 1) * gapRow;
        const left = (width - rowW) / 2;
        row.forEach((e, i) => pos.set(e, { x: left + i * (w + gapRow), y: li * (boxH + gapY), w }));
      });
    }

    const pad = 2;
    const svg = el("svg", { viewBox: `${-pad} ${-pad} ${width + pad * 2} ${height + pad * 2}`, width: width + pad * 2, height: height + pad * 2, "aria-hidden": "true", focusable: "false" });
    const lines = el("g", {}, svg);
    for (const [a, b] of rels) {
      const p = pos.get(a);
      const c = pos.get(b);
      const pw = p.w || boxW;
      const cw = c.w || boxW;
      let d;
      let foot;
      let tick;
      if (horizontal) {
        const x1 = p.x + pw;
        const y1 = p.y + boxH / 2;
        const x2 = c.x;
        const y2 = c.y + boxH / 2;
        const mid = (x2 - x1) / 2;
        d = `M${x1} ${y1} C${x1 + mid} ${y1} ${x2 - mid} ${y2} ${x2} ${y2}`;
        foot = `M${x2 - 11} ${y2} L${x2} ${y2 - 6} M${x2 - 11} ${y2} L${x2} ${y2} M${x2 - 11} ${y2} L${x2} ${y2 + 6}`;
        tick = `M${x1 + 7} ${y1 - 5} L${x1 + 7} ${y1 + 5}`;
      } else {
        const x1 = p.x + pw / 2;
        const y1 = p.y + boxH;
        const x2 = c.x + cw / 2;
        const y2 = c.y;
        const mid = (y2 - y1) / 2;
        d = `M${x1} ${y1} C${x1} ${y1 + mid} ${x2} ${y2 - mid} ${x2} ${y2}`;
        foot = `M${x2} ${y2 - 11} L${x2 - 6} ${y2} M${x2} ${y2 - 11} L${x2} ${y2} M${x2} ${y2 - 11} L${x2 + 6} ${y2}`;
        tick = `M${x1 - 5} ${y1 + 7} L${x1 + 5} ${y1 + 7}`;
      }
      el("path", { d, class: "e-line" }, lines);
      el("path", { d: foot, class: "e-line" }, lines);
      el("path", { d: tick, class: "e-line" }, lines);
    }
    for (const [name, at] of pos) {
      const w = at.w || boxW;
      const g = el("g", {}, svg);
      el("rect", { x: at.x, y: at.y, width: w, height: boxH, rx: 6, class: "e-box" }, g);
      const t = el("text", { x: at.x + w / 2, y: at.y + boxH / 2 + 4.5, "text-anchor": "middle", class: "e-name" }, g);
      t.textContent = name;
    }
    const cap = document.createElement("p");
    cap.className = "sa-erd-cap";
    cap.textContent = rels.length
      ? "Each line joins a table to one that holds many of its rows. The forked end is the many side."
      : "These tables stand on their own, with no relationships between them.";
    container.replaceChildren(svg, cap);
    container.dataset.orient = horizontal ? "h" : "v";
  }

  render();
  if ("ResizeObserver" in window) {
    const host = container.parentElement;
    let last = host.clientWidth;
    new ResizeObserver(() => {
      if (Math.abs(host.clientWidth - last) < 24) return;
      last = host.clientWidth;
      render();
    }).observe(host);
  }
}
