// Generates the 24 "Build a SQL app" thumbnails (spec section 13).
// Usage: node scripts/sqlapp/thumbnails.mjs _data/sqlapp/catalog.json assets/img/sqlapp
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const [catPath, outDir] = process.argv.slice(2);
const catalog = JSON.parse(readFileSync(catPath, 'utf8'));
mkdirSync(outDir, { recursive: true });

const FONT = 'Segoe UI, system-ui, -apple-system, sans-serif';
const ACC = { websites: '#0e7a6e', tools: '#0f6cbd', dashboards: '#5c2e91', ai: '#a4265e', apis: '#3b5b7a' };
const INK = '#1f2328', INK2 = '#59636e', LINE = '#d6dbe1', PH = '#c5ced8', PH2 = '#e3e8ed', BG = '#f6f8fa', SOFT = '#eef1f4';
const OK = ['#dff6dd', '#0e700e'], WARN = ['#fff4ce', '#7a5800'], BAD = ['#fde7e9', '#b10e1c'];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const mix = (hex, t) => {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.round(c + (255 - c) * t).toString(16).padStart(2, '0');
  return '#' + f(n >> 16) + f((n >> 8) & 255) + f(n & 255);
};
const tw = (s, size, weight = 400) => {
  let w = 0;
  for (const ch of String(s)) {
    if (" .,:;'!|ijl()[]{}/".includes(ch)) w += 0.28;
    else if ('frtI1'.includes(ch)) w += 0.38;
    else if ('mwMW%'.includes(ch)) w += 0.84;
    else if (/[A-Z]/.test(ch)) w += 0.62;
    else if (/[0-9$+]/.test(ch)) w += 0.55;
    else w += 0.52;
  }
  return w * size * (weight >= 600 ? 1.05 : 1);
};

// primitives
const T = (x, y, s, size = 32, o = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}"${o.w ? ` font-weight="${o.w}"` : ''} fill="${o.fill || INK}"${o.a ? ` text-anchor="${o.a}"` : ''}>${esc(s)}</text>`;
const R = (x, y, w, h, o = {}) => {
  const st = o.stroke === undefined ? LINE : o.stroke;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 12}" fill="${o.fill || '#fff'}"${st ? ` stroke="${st}" stroke-width="${o.sw || 2}"` : ''}${o.op ? ` opacity="${o.op}"` : ''}/>`;
};
const B = (x, y, w, h = 16, fill = PH) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}"/>`;
const C = (cx, cy, r, fill, o = '') => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"${o}/>`;
const shadow = (x, y, w, h, rx = 12) =>
  `<rect x="${x}" y="${y + 6}" width="${w}" height="${h}" rx="${rx}" fill="#1f2328" opacity=".07"/><rect x="${x}" y="${y + 2}" width="${w}" height="${h}" rx="${rx}" fill="#1f2328" opacity=".06"/>`;

const ICONS = {
  search: '<circle cx="7" cy="7" r="4.5"/><path d="m10.4 10.4 3.6 3.6"/>',
  clock: '<circle cx="8" cy="8" r="6"/><path d="M8 4.8V8l2.4 1.5"/>',
  building: '<path d="M3 14V3h6v11M9 6h4v8M2 14h12M5 5.5h2M5 8h2M5 10.5h2"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  x: '<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>',
  bolt: '<path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8Z"/>',
  db: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
  table: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 6.5h12M6.5 6.5V13"/>',
  file: '<path d="M4 1.5h5.5L13 5v9.5H4Z M9.5 1.5V5H13"/>',
  sparkle: '<path d="M8 1.5 9.6 6.4 14.5 8 9.6 9.6 8 14.5 6.4 9.6 1.5 8 6.4 6.4Z"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  chev: '<path d="m4 6 4 4 4-4"/>',
  cal: '<rect x="2" y="3" width="12" height="11" rx="1.5"/><path d="M2 6.5h12M5 1.5v3M11 1.5v3"/>',
  person: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 14c.5-3 2.6-4.5 5-4.5s4.5 1.5 5 4.5"/>',
  cart: '<path d="M1.5 2.5h2l1.5 8h7.5l1.5-6H4.2"/><circle cx="6" cy="13" r="1"/><circle cx="12" cy="13" r="1"/>',
  loc: '<path d="M8 14.5s4.5-4.2 4.5-8a4.5 4.5 0 0 0-9 0c0 3.8 4.5 8 4.5 8Z"/><circle cx="8" cy="6.5" r="1.6"/>',
  warn: '<path d="M8 2 14.5 13.5h-13Z M8 6.5v3.2M8 11.6v.2"/>',
  arrow: '<path d="M2.5 8h11M9.5 4l4 4-4 4"/>',
  send: '<path d="M2 8 14 2l-3 12-3-5Z"/>',
  key: '<circle cx="5" cy="8" r="3"/><path d="M8 8h6.5M12 8v2.5M14.2 8v2"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  eye: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z"/><circle cx="8" cy="8" r="2"/>',
  pencil: '<path d="M10.5 2.5l3 3-8 8H2.5v-3Z"/>',
  trash: '<path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9"/>',
  bot: '<rect x="3" y="5" width="10" height="8" rx="2"/><path d="M8 2.5V5"/><circle cx="6" cy="9" r=".6"/><circle cx="10" cy="9" r=".6"/>',
  upload: '<path d="M8 11V2.5M4.5 6 8 2.5 11.5 6M2.5 13.5h11"/>',
};
const I = (name, x, y, size, color, sw = 1.6, filled = false) =>
  `<g transform="translate(${x} ${y}) scale(${+(size / 16).toFixed(3)})" ${filled ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"`}>${ICONS[name]}</g>`;

// pill: returns { s, w }
function pill(x, y, label, o = {}) {
  const size = o.size || 28, h = o.h || 48, pad = o.pad ?? Math.round(h * 0.42), w8 = o.w || 600;
  const iw = o.icon ? size * 0.95 + 10 : 0;
  const w = o.width || Math.round(tw(label, size, w8) + pad * 2 + iw);
  const x0 = o.a === 'end' ? x - w : o.a === 'middle' ? x - w / 2 : x;
  let s = `<rect x="${x0}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? h / 2}" fill="${o.bg || SOFT}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="2"` : ''}/>`;
  const cx = o.width ? x0 + (w - (tw(label, size, w8) + iw)) / 2 : x0 + pad;
  if (o.icon) s += I(o.icon, cx, y + (h - size * 0.95) / 2, size * 0.95, o.fg || INK2, o.isw || 1.8, o.ifill);
  s += T(cx + iw, Math.round(y + h / 2 + size * 0.35), label, size, { w: w8, fill: o.fg || INK2 });
  return { s, w, x0 };
}
const btn = (x, y, w, h, label, acc, size = 32, o = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${o.rx ?? 10}" fill="${o.bg || acc}"${o.stroke ? ` stroke="${o.stroke}" stroke-width="2"` : ''}/>` +
  T(x + w / 2, Math.round(y + h / 2 + size * 0.35), label, size, { w: 600, fill: o.fg || '#fff', a: 'middle' });
const av = (cx, cy, r, ini, color, ring = '') =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}"${ring ? ` stroke="${ring}" stroke-width="4"` : ''}/>` +
  (ini ? T(cx, Math.round(cy + r * 0.36), ini, Math.max(28, Math.round(r * 0.95)), { w: 600, fill: '#fff', a: 'middle' }) : '');
const AVC = ['#0f6cbd', '#8764b8', '#038387', '#ca5010', '#4f6bed', '#c239b3'];

// frame
const BAR = 96;
const BODY_PATH = `M0 ${BAR}H1280V788Q1280 800 1268 800H12Q0 800 0 788Z`;
function frame(item, acc, title, body, barRight = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 800" role="img" font-family="${FONT}">` +
    `<title>${esc(item.thumbnail.alt)}</title>` +
    `<rect width="1280" height="800" rx="12" fill="${BG}"/>` +
    `<path d="M0 ${BAR}V12Q0 0 12 0H1268Q1280 0 1280 12V${BAR}Z" fill="${acc}"/>` +
    `<rect x="40" y="28" width="40" height="40" rx="10" fill="#fff" opacity=".28"/>` +
    T(100, 64, title, 42, { w: 600, fill: '#fff' }) + barRight + body +
    `<rect x="2" y="2" width="1276" height="796" rx="11" fill="none" stroke="#1f2328" stroke-opacity=".22" stroke-width="4"/></svg>`;
}
const navBars = (xs = [880, 1000]) => xs.map((x) => B(x, 41, 84, 14, 'rgba(255,255,255,.55)')).join('') + C(1220, 48, 22, 'rgba(255,255,255,.35)');
const barAvatar = () => C(1220, 48, 22, 'rgba(255,255,255,.35)');

// ---------- designs ----------
const D = {};

D['landing-waitlist'] = (a) => {
  let s = T(640, 300, 'Trips that plan themselves', 72, { w: 700, a: 'middle' });
  s += B(370, 346, 540, 18) + B(450, 380, 380, 18);
  s += R(280, 446, 490, 92, { stroke: '#aeb8c3', sw: 3 }) + T(316, 505, 'Email', 36, { fill: '#8a949e' });
  s += btn(786, 446, 214, 92, 'Join waitlist', a, 34);
  const label = '2,418 people on the list', lw = tw(label, 36, 600), pw = 130 + lw + 40, px = 640 - pw / 2;
  s += `<rect x="${px}" y="600" width="${pw}" height="84" rx="42" fill="${mix(a, 0.88)}"/>`;
  s += [0, 1, 2].map((i) => C(px + 46 + i * 30, 642, 24, AVC[i + 1], ` stroke="${mix(a, 0.88)}" stroke-width="5"`)).join('');
  s += T(px + 150, 655, label, 36, { w: 700, fill: INK });
  return { title: 'Relecloud', body: s, right: navBars() };
};

D['business-site'] = (a) => {
  const tints = ['#e4efe9', '#e8eef5', '#f3ece2', '#eae7f3'];
  const shapes = [
    (x, y) => `<path d="M${x - 80} ${y + 50}L${x} ${y - 55}L${x + 80} ${y + 50}Z" fill="#7aa58f"/><path d="M${x - 14} ${y + 50}L${x} ${y + 10}L${x + 14} ${y + 50}Z" fill="#3f6b55"/>`,
    (x, y) => R(x - 50, y - 60, 100, 120, { rx: 30, fill: '#6f8fb3', stroke: false }) + R(x - 30, y - 10, 60, 44, { rx: 10, fill: '#4f6f93', stroke: false }),
    (x, y) => R(x - 26, y - 62, 52, 22, { rx: 8, fill: '#b98b55', stroke: false }) + R(x - 40, y - 40, 80, 100, { rx: 20, fill: '#e2b46e', stroke: false }) + C(x, y + 10, 22, '#fff4dc'),
    (x, y) => `<path d="M${x - 90} ${y + 50}L${x - 30} ${y - 40}L${x + 10} ${y + 10}L${x + 40} ${y - 20}L${x + 90} ${y + 50}Z" fill="#8d82b5"/>`,
  ];
  const prices = ['$249', '$129', '$39', '$89'];
  let s = '';
  for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
    const x = 40 + c * 284, y = 128 + r * 330, i = (r * 4 + c) % 4;
    s += R(x, y, 264, 306) + R(x + 12, y + 12, 240, 180, { rx: 8, fill: tints[i], stroke: false }) + shapes[(i + r) % 4](x + 132, y + 108);
    s += B(x + 22, y + 214, 150, 18, PH);
    s += r === 0 ? T(x + 22, y + 276, prices[c], 34, { w: 600 }) : B(x + 22, y + 252, 90, 18, PH2);
  }
  s += `<path d="${BODY_PATH}" fill="#1f2328" opacity=".22"/>`;
  s += `<rect x="784" y="${BAR}" width="16" height="704" fill="#1f2328" opacity=".08"/>`;
  s += `<path d="M800 ${BAR}H1280V788Q1280 800 1268 800H800Z" fill="#fff"/>`;
  s += T(840, 182, 'Request a quote', 44, { w: 700 }) + I('x', 1196, 146, 40, INK2, 2);
  s += R(840, 220, 400, 100, { fill: '#f6f8fa' }) + R(856, 236, 68, 68, { rx: 8, fill: tints[0], stroke: false }) + `<path d="M866 294L890 250L914 294Z" fill="#7aa58f"/>` + B(944, 252, 170, 18, INK2) + B(944, 284, 100, 16, PH);
  [356, 466].forEach((y) => (s += B(840, y, 120, 16, PH) + R(840, y + 30, 400, 64, { stroke: '#aeb8c3' })));
  s += B(840, 576, 120, 16, PH) + R(840, 606, 400, 64, { stroke: '#aeb8c3' });
  s += btn(840, 696, 400, 76, 'Send request', a, 34);
  return { title: 'Fabrikam Outdoor', body: s, right: navBars([600]) };
};

D['booking-site'] = (a) => {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
  const taken = new Set(['0-1', '1-0', '2-2', '3-1', '3-3', '4-0', '0-3', '2-4', '4-4']);
  let s = '';
  days.forEach((d, c) => {
    const x = 40 + c * 162;
    s += T(x + 73, 162, d, 30, { w: 600, fill: INK2, a: 'middle' });
    for (let r = 0; r < 5; r++) {
      const y = 190 + r * 114;
      if (c === 1 && r === 2) {
        s += R(x, y, 146, 96, { fill: a, stroke: false }) + T(x + 73, y + 60, '10:00', 34, { w: 700, fill: '#fff', a: 'middle' });
      } else if (taken.has(`${c}-${r}`)) s += R(x, y, 146, 96, { fill: PH2, stroke: false });
      else s += R(x, y, 146, 96, { fill: mix(a, 0.92), stroke: mix(a, 0.6) }) + B(x + 33, y + 40, 80, 16, mix(a, 0.55));
    }
  });
  s += shadow(864, 128, 376, 640) + R(864, 128, 376, 640);
  s += T(900, 200, 'Your lesson', 40, { w: 700 });
  s += R(900, 236, 304, 150, { rx: 10, fill: mix(a, 0.88), stroke: false }) + I('cal', 924, 260, 40, a, 1.6) + T(980, 292, 'Tue, 10:00', 36, { w: 600, fill: INK });
  s += B(980, 330, 130, 16, mix(a, 0.55));
  s += I('person', 900, 424, 36, INK2) + B(952, 434, 170, 18) + I('clock', 900, 494, 36, INK2) + B(952, 504, 120, 18);
  s += `<path d="M900 572H1204" stroke="${LINE}" stroke-width="2"/>` + B(900, 600, 110, 18) + B(1124, 600, 80, 18, INK2);
  s += btn(900, 660, 304, 80, 'Confirm', a, 34);
  return { title: 'Alpine Ski House', body: s, right: navBars([1000]) };
};

D['online-store'] = (a) => {
  let s = R(40, 128, 600, 640, { fill: mix(a, 0.9), stroke: false });
  // toy plane
  const px = 340, py = 450;
  s += `<path d="M${px - 210} ${py - 18}H${px + 120}Q${px + 200} ${py - 18} ${px + 200} ${py + 8}Q${px + 200} ${py + 34} ${px + 120} ${py + 34}H${px - 210}Z" fill="#e9a23b"/>`;
  s += `<path d="M${px - 40} ${py - 18}L${px - 10} ${py - 150}H${px + 50}L${px + 60} ${py - 18}Z" fill="#d6524a"/>`;
  s += `<path d="M${px - 40} ${py + 34}L${px - 10} ${py + 150}H${px + 50}L${px + 60} ${py + 34}Z" fill="#c2443d"/>`;
  s += `<path d="M${px - 210} ${py - 18}L${px - 230} ${py - 100}H${px - 180}L${px - 150} ${py - 18}Z" fill="#d6524a"/>`;
  s += C(px + 110, py + 6, 18, '#fff', ` opacity=".85"`) + R(px + 196, py - 70, 14, 156, { rx: 7, fill: '#5b6670', stroke: false });
  s += T(690, 214, 'Stunt plane', 56, { w: 700 });
  s += B(690, 246, 220, 18) + T(690, 330, '$39.99', 48, { w: 600 });
  s += pill(690, 360, 'Only 3 left', { bg: BAD[0], fg: BAD[1], size: 44, h: 80, icon: 'warn', isw: 2 }).s;
  s += btn(690, 474, 550, 92, 'Add to cart', a, 36);
  s += R(690, 598, 550, 130, { fill: WARN[0], stroke: '#e3c35a' }) + I('clock', 722, 641, 46, WARN[1], 1.8);
  s += T(790, 678, 'Cart hold', 36, { w: 600, fill: WARN[1] }) + T(1204, 682, '9:42', 52, { w: 700, fill: WARN[1], a: 'end' });
  const cart = I('cart', 1168, 30, 36, '#fff', 1.6) + C(1210, 34, 15, '#fff') + T(1210, 44, '1', 28, { w: 700, fill: a, a: 'middle' });
  return { title: 'Tailspin Toys', body: s, right: B(900, 41, 84, 14, 'rgba(255,255,255,.55)') + B(1020, 41, 84, 14, 'rgba(255,255,255,.55)') + cart };
};

D['store-locator'] = (a) => {
  // map
  let s = `<path d="M500 128H1228Q1240 128 1240 140V756Q1240 768 1228 768H500Z" fill="#e8eee4"/>`;
  s += `<path d="M1240 560Q1120 600 1080 680Q1060 730 1090 768H1228Q1240 768 1240 756Z" fill="#cfe1ef"/>`;
  s += R(560, 180, 220, 160, { rx: 30, fill: '#d3e6c9', stroke: false });
  s += `<g stroke="#fff" stroke-linecap="round" fill="none"><path d="M500 420H1240M820 128V768M500 640L1240 260" stroke-width="26"/><path d="M640 128V768M1020 128V560M500 250H820M820 560H1240" stroke-width="14"/></g>`;
  const pin = (x, y, n, hi) => `<path d="M${x} ${y}L${x - 22} ${y - 34}A30 30 0 1 1 ${x + 22} ${y - 34}Z" fill="${hi ? a : mix(a, 0.25)}" stroke="#fff" stroke-width="4"/>` + T(x, y - 44, n, 30, { w: 700, fill: '#fff', a: 'middle' });
  s += C(760, 470, 34, '#0f6cbd', ' opacity=".18"') + C(760, 470, 14, '#0f6cbd', ' stroke="#fff" stroke-width="5"');
  s += pin(880, 410, '1', true) + pin(1010, 600, '2') + pin(620, 260, '3');
  // list
  s += R(40, 128, 440, 640);
  s += R(64, 152, 392, 76, { stroke: '#aeb8c3' }) + I('loc', 84, 172, 36, a, 1.8) + T(136, 202, 'Near me', 32, { w: 600 });
  const rows = [['1', '0.4 mi'], ['2', '1.2 mi'], ['3', '2.7 mi']];
  rows.forEach(([n, d], i) => {
    const y = 256 + i * 168;
    if (i === 0) s += R(52, y, 416, 152, { rx: 10, fill: mix(a, 0.9), stroke: false });
    s += C(100, y + 50, 26, i === 0 ? a : mix(a, 0.25)) + T(100, y + 61, n, 30, { w: 700, fill: '#fff', a: 'middle' });
    s += B(144, y + 38, 120, 20, INK2) + B(144, y + 78, 100, 16, PH) + B(144, y + 108, 80, 16, PH2);
    s += T(452, y + 64, d, 44, { w: 700, fill: i === 0 ? a : INK, a: 'end' });
  });
  return { title: 'Fourth Coffee', body: s, right: navBars([1000]) };
};

D['task-board'] = (a) => {
  const cols = [['To do', 3], ['Doing', 2], ['Done', 2]];
  const dates = { '0-0': 'Nov 18', '0-1': 'Nov 20', '1-0': 'Nov 14' };
  const ini = [['AL', 0], ['MK', 1], ['RD', 2], ['JS', 3], ['TP', 4], ['AL', 0], ['MK', 1]];
  let s = '', k = 0;
  cols.forEach(([name, n], c) => {
    const x = 40 + c * 406;
    s += R(x, 128, 388, 640, { fill: SOFT, stroke: false });
    s += T(x + 24, 184, name, 40, { w: 700 }) + pill(x + 364, 150, String(n), { a: 'end', size: 28, h: 44, bg: '#fff' }).s;
    for (let i = 0; i < n; i++) {
      const y = 214 + i * 176, done = c === 2, hot = c === 1 && i === 0;
      s += R(x + 16, y, 356, 158, { stroke: hot ? a : LINE, sw: hot ? 3 : 2 });
      s += B(x + 40, y + 30, done ? 220 : 270, 18, done ? PH2 : INK2) + B(x + 40, y + 62, 170, 16, done ? PH2 : PH);
      const [ii, ci] = ini[k++];
      s += av(x + 72, y + 116, 28, ii, AVC[ci]);
      const d = dates[`${c}-${i}`];
      if (d) s += pill(x + 348, y + 90, d, { a: 'end', size: 32, h: 52, bg: hot ? WARN[0] : SOFT, fg: hot ? WARN[1] : INK2 }).s;
      if (done) s += C(x + 324, y + 116, 22, OK[1]) + I('check', x + 310, y + 102, 28, '#fff', 2.4);
    }
  });
  const stack = [0, 1, 2].map((i) => C(1140 + i * 36, 48, 22, AVC[i], ` stroke="#fff" stroke-width="4"`)).join('');
  return { title: 'Contoso launch', body: s, right: stack };
};

D['crm-lite'] = (a) => {
  const cols = ['Lead', 'Qualified', 'Proposal', 'Won'];
  let s = '';
  cols.forEach((name, c) => {
    const W = [252, 408, 252, 252], w = W[c], x = 32 + W.slice(0, c).reduce((p, v) => p + v + 16, 0);
    s += R(x, 128, w, 640, { fill: SOFT, stroke: false }) + T(x + 22, 182, name, 36, { w: 700 });
    if (c === 1) s += B(x + w - 92, 162, 70, 16, PH);
    const n = [3, 3, 2, 1][c];
    for (let i = 0; i < n; i++) {
      const y = 208 + i * 180, cx = x + 12, cw = w - 24;
      if (c === 1 && i === 0) {
        s += shadow(cx, y, cw, 160) + R(cx, y, cw, 160, { stroke: a, sw: 3 });
        s += T(cx + 24, y + 56, 'Northwind Traders', 34, { w: 700 }) + T(cx + 24, y + 124, '$18,400', 52, { w: 700, fill: a });
        s += av(cx + cw - 46, y + 110, 26, '', AVC[1]);
      } else if (c === 1 && i === 1) {
        s += R(cx, y, cw, 160, { stroke: '#e3c35a', sw: 3 }) + B(cx + 22, y + 32, 170, 18, INK2) + B(cx + 22, y + 62, 100, 16, PH);
        s += pill(cx + 20, y + 92, 'Possible duplicate', { bg: WARN[0], fg: WARN[1], size: 32, h: 52, icon: 'warn', pad: 16 }).s;
      } else {
        s += R(cx, y, cw, 160) + B(cx + 22, y + 34, c === 1 ? 240 : c === 3 ? 100 : [130, 110, 140][i % 3], 18, INK2) + B(cx + 22, y + 68, 100, 16, PH);
        s += B(cx + 22, y + 112, 90, 22, c === 3 ? OK[1] : mix(a, 0.6)) + av(cx + cw - 40, y + 124, 20, '', AVC[(c + i + 2) % 6]);
        if (c === 3) s += C(cx + cw - 40, y + 44, 20, OK[1]) + I('check', cx + cw - 52, y + 32, 24, '#fff', 2.4);
      }
    }
  });
  return { title: 'Pipeline', body: s, right: navBars([1000]) };
};

D['inventory-orders'] = (a) => {
  let s = T(40, 184, 'Stock', 48, { w: 700 }) + B(190, 162, 160, 18, PH);
  s += `<rect x="984" y="132" width="256" height="72" rx="10" fill="${a}"/>` + I('plus', 1010, 150, 36, '#fff', 2.2) + T(1060, 180, 'Reorder', 34, { w: 600, fill: '#fff' });
  s += R(40, 230, 1200, 538);
  s += `<path d="M42 300H1238" stroke="${LINE}" stroke-width="2"/>` + B(132, 256, 90, 16, PH) + B(1030, 256, 120, 16, PH);
  const rows = [['128', 0], ['4', 1], ['86', 0], ['2', 1], ['240', 0], ['57', 0]];
  rows.forEach(([n, low], i) => {
    const y = 302 + i * 77;
    if (low) s += `<rect x="42" y="${y}" width="1196" height="77" fill="${WARN[0]}"/><rect x="42" y="${y}" width="8" height="77" fill="#c19c00"/>`;
    if (i) s += `<path d="M42 ${y}H1238" stroke="${LINE}" stroke-width="2"/>`;
    s += low ? R(72, y + 22, 34, 34, { rx: 8, fill: a, stroke: false }) + I('check', 75, y + 25, 28, '#fff', 2.4) : R(72, y + 22, 34, 34, { rx: 8, stroke: '#9aa5b1' });
    s += R(132, y + 16, 46, 46, { rx: 8, fill: mix(['#0f6cbd', '#8764b8', '#038387'][i % 3], 0.8), stroke: false });
    s += B(200, y + 30, [260, 220, 300, 190, 240, 280][i], 18, INK2) + B(600, y + 30, 140, 16, PH2);
    if (low) s += pill(850, y + 13, 'Low', { bg: BAD[0], fg: BAD[1], size: 32, h: 52 }).s;
    s += T(1150, y + 51, n, 34, { w: low ? 700 : 400, fill: low ? BAD[1] : INK2, a: 'end' });
  });
  return { title: 'Wide World Importers', body: s, right: barAvatar() };
};

D['spreadsheet-app'] = (a) => {
  let s = R(40, 128, 520, 640);
  s += I('file', 64, 150, 36, INK2) + T(112, 180, 'orders.csv', 32, { w: 600 });
  s += `<rect x="42" y="214" width="516" height="56" fill="${SOFT}"/>`;
  const cx = [42, 102, 254, 406, 558];
  ['A', 'B', 'C'].forEach((l, i) => (s += T((cx[i + 1] + cx[i + 2]) / 2, 254, l, 32, { w: 600, fill: INK2, a: 'middle' })));
  s += `<g stroke="${LINE}" stroke-width="2">`;
  for (let r = 0; r <= 8; r++) s += `<path d="M42 ${270 + r * 60}H558"/>`;
  [102, 254, 406].forEach((x) => (s += `<path d="M${x} 214V766"/>`));
  s += '</g>';
  for (let r = 0; r < 8; r++) {
    const y = 270 + r * 60;
    s += T(72, y + 40, String(r + 1), 28, { fill: '#8a949e', a: 'middle' });
    s += B(118, y + 24, [96, 120, 80, 110, 100, 90, 116, 84][r], 14, '#9aa5b1') + B(270, y + 24, [70, 100, 88, 60, 96, 76, 90, 64][r], 14, '#9aa5b1') + B(422, y + 24, [60, 84, 70, 92, 66, 80, 58, 88][r], 14, '#9aa5b1');
  }
  s += C(600, 448, 30, a) + I('arrow', 584, 432, 32, '#fff', 2.2);
  s += R(640, 128, 600, 640);
  s += R(664, 152, 552, 72, { stroke: '#aeb8c3' }) + I('search', 684, 170, 36, INK2, 1.8) + T(734, 200, 'Search', 32, { fill: '#8a949e' });
  for (let r = 0; r < 6; r++) {
    const y = 248 + r * 72, sel = r === 1;
    if (sel) s += R(652, y, 576, 72, { rx: 8, fill: mix(a, 0.88), stroke: false });
    else if (r) s += `<path d="M664 ${y}H1216" stroke="${LINE}" stroke-width="2"/>`;
    s += B(684, y + 28, [150, 170, 130, 160, 140, 150][r], 16, sel ? a : INK2) + B(880, y + 28, 100, 16, PH) + B(1040, y + 28, 70, 16, PH);
  }
  s += shadow(860, 420, 356, 324) + R(860, 420, 356, 324, { stroke: mix(a, 0.5) });
  s += T(888, 476, 'Edit order', 34, { w: 700 });
  s += B(888, 504, 90, 14, PH) + R(888, 528, 300, 52, { rx: 8, stroke: '#aeb8c3' }) + B(904, 548, 150, 14, INK2);
  s += B(888, 598, 90, 14, PH) + R(888, 622, 300, 52, { rx: 8, stroke: '#aeb8c3' }) + B(904, 642, 110, 14, INK2);
  s += btn(1048, 684, 140, 52, 'Save', a, 32, { rx: 8 });
  return { title: 'Fabrikam orders', body: s, right: barAvatar() };
};

D['support-desk'] = (a) => {
  const sw = `<rect x="868" y="18" width="300" height="60" rx="10" fill="#fff"/>` + I('building', 886, 30, 36, a, 1.6) + T(936, 61, 'Litware', 34, { w: 700 }) + I('chev', 1120, 32, 32, INK2, 2);
  let s = T(40, 186, 'Open tickets', 48, { w: 700 }) + B(360, 164, 120, 18, PH);
  s += R(40, 224, 1200, 544);
  const rows = [['0:42', BAD], ['1:15', WARN], ['3:30', null], ['5:10', null], ['6:45', null]];
  rows.forEach(([t, k], i) => {
    const y = 226 + i * 108;
    if (i) s += `<path d="M42 ${y}H1238" stroke="${LINE}" stroke-width="2"/>`;
    s += C(84, y + 54, 10, k ? k[1] : '#9aa5b1');
    s += B(120, y + 34, [420, 360, 460, 330, 390][i], 20, INK2) + B(120, y + 68, [220, 260, 180, 240, 200][i], 16, PH);
    s += av(860, y + 54, 26, '', AVC[i % 6]);
    s += pill(1210, y + 26, t, { a: 'end', size: 32, h: 56, icon: 'clock', bg: k ? k[0] : SOFT, fg: k ? k[1] : INK2, width: 168 }).s;
  });
  return { title: 'Helpdesk', body: s, right: sw + C(1214, 48, 22, 'rgba(255,255,255,.35)') };
};

D['team-wiki'] = (a) => {
  let s = R(40, 128, 780, 640);
  s += T(84, 214, 'Onboarding guide', 52, { w: 700 }) + B(84, 244, 260, 16, PH);
  const lines = (y, ws, c = PH) => ws.map((w, i) => B(84, y + i * 38, w, 16, c)).join('');
  s += lines(298, [660, 690, 610, 420]);
  s += `<rect x="70" y="${452}" width="720" height="92" rx="8" fill="${mix(a, 0.9)}"/>` + lines(474, [640, 380], mix(a, 0.45));
  s += B(84, 580, 300, 24, INK2) + lines(630, [670, 600, 520]);
  s += R(844, 128, 396, 640);
  s += T(872, 192, 'History', 40, { w: 700 });
  const ver = [['Today', 0], ['Nov 20', 1], ['Nov 12', 2], [null, 3]];
  ver.forEach(([d, c], i) => {
    const y = 220 + i * 102, sel = i === 1;
    if (sel) s += `<rect x="856" y="${y}" width="372" height="92" rx="10" fill="${mix(a, 0.88)}"/><rect x="856" y="${y}" width="8" height="92" rx="4" fill="${a}"/>`;
    s += av(912, y + 46, 26, '', AVC[c + 1]);
    s += d ? T(956, y + 46, d, 34, { w: 600, fill: sel ? a : INK }) : B(956, y + 26, 100, 18, PH);
    s += B(956, y + 60, [150, 120, 170, 130][i], 14, PH);
  });
  s += btn(860, 664, 364, 80, 'Restore this version', a, 32);
  return { title: 'Contoso wiki', body: s, right: barAvatar() };
};

D['invoices'] = (a) => {
  let s = T(40, 186, 'Invoices', 48, { w: 700 }) + B(270, 164, 140, 18, PH);
  s += R(40, 222, 1200, 344);
  const rows = [['$4,200', 'Paid', OK], ['$2,750', 'Due', WARN], ['$1,980', 'Overdue', BAD], ['$3,400', 'Paid', OK]];
  rows.forEach(([amt, st, k], i) => {
    const y = 224 + i * 85;
    if (i) s += `<path d="M42 ${y}H1238" stroke="${LINE}" stroke-width="2"/>`;
    s += B(76, y + 34, 120, 16, PH) + B(250, y + 34, [260, 220, 300, 240][i], 18, INK2);
    s += T(900, y + 54, amt, 34, { w: 600, a: 'end' });
    s += pill(1204, y + 18, st, { a: 'end', bg: k[0], fg: k[1], size: 30, h: 50, width: 170 }).s;
  });
  s += R(40, 594, 1200, 174);
  s += T(76, 662, 'Total', 30, { fill: INK2 }) + T(76, 726, '$24,300', 52, { w: 700 });
  const bx = 420, bw = 784;
  s += `<rect x="${bx}" y="660" width="${bw * 0.55}" height="40" rx="0" fill="#2f9e44"/><rect x="${bx + bw * 0.55}" y="660" width="${bw * 0.3}" height="40" fill="#e3b021"/><rect x="${bx + bw * 0.85}" y="660" width="${bw * 0.15}" height="40" fill="#d13438"/>`;
  return { title: 'VanArsdel', body: s, right: navBars([1000]) };
};

D['budget-tracker'] = (a) => {
  let s = R(40, 128, 560, 640);
  const cx = 320, cy = 448, r = 178, L = 2 * Math.PI * r;
  const segs = [[1100, '#0b4f8c'], [420, '#0f6cbd'], [260, '#4b98de'], [210, '#8bbcec'], [150, '#c4dcf5']];
  const tot = 2140;
  let off = 0;
  segs.forEach(([v, col]) => {
    const len = (v / tot) * L;
    s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${col}" stroke-width="64" stroke-dasharray="${(len - 6).toFixed(1)} ${(L - len + 6).toFixed(1)}" stroke-dashoffset="${(-off).toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`;
    off += len;
  });
  s += T(cx, cy + 6, '$2,140', 60, { w: 700, a: 'middle' }) + T(cx, cy + 52, 'November', 30, { fill: INK2, a: 'middle' });
  s += R(632, 128, 608, 640);
  const cats = [['Rent', '$1,100'], ['Groceries', '$420'], ['Transport', '$260'], ['Dining', '$210'], ['Other', '$150']];
  cats.forEach(([n, v], i) => {
    const y = 152 + i * 120;
    if (i) s += `<path d="M656 ${y - 4}H1216" stroke="${LINE}" stroke-width="2"/>`;
    s += R(664, y + 34, 36, 36, { rx: 8, fill: segs[i][1], stroke: false });
    s += T(724, y + 64, n, 34, { w: 600 }) + T(1208, y + 64, v, 34, { w: 600, a: 'end' });
    s += B(724, y + 86, 300 * (segs[i][0] / 1100), 8, mix(segs[i][1], 0.4));
  });
  return { title: 'Budget', body: s, right: navBars([1000]) };
};

const line = (pts, x0, y0, w, h, max) => pts.map((v, i) => `${(x0 + (i * w) / (pts.length - 1)).toFixed(0)},${(y0 + h - (v / max) * h).toFixed(0)}`).join(' ');

D['sales-dashboard'] = (a) => {
  const kpi = [['Revenue', '$1.2M', INK], ['Orders', '8,412', INK], ['Growth', '+12%', OK[1]]];
  let s = '';
  kpi.forEach(([l, v, c], i) => {
    const x = 40 + i * 408;
    s += R(x, 128, 384, 150) + T(x + 28, 180, l, 30, { fill: INK2 }) + T(x + 28, 248, v, 56, { w: 700, fill: c });
  });
  s += R(40, 302, 1200, 300);
  s += `<g stroke="${PH2}" stroke-width="2">` + [380, 450, 520].map((y) => `<path d="M72 ${y}H1208"/>`).join('') + '</g>';
  const pts = [30, 38, 34, 46, 44, 55, 52, 63, 60, 72, 78, 92];
  const p = line(pts, 72, 340, 1136, 230, 100);
  s += `<polygon points="72,570 ${p} 1208,570" fill="${mix(a, 0.88)}"/><polyline points="${p}" fill="none" stroke="${a}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>`;
  s += C(1208, 340 + 230 - 0.92 * 230, 12, a, ' stroke="#fff" stroke-width="5"');
  s += B(72, 330, 160, 16, PH);
  s += R(40, 626, 1200, 142, { stroke: a, sw: 4 });
  s += I('sparkle', 72, 676, 42, a, 0, true) + T(134, 711, 'Which region grew fastest?', 38, { fill: INK });
  s += btn(1060, 650, 156, 94, 'Ask', a, 36);
  return { title: 'Proseware sales', body: s, right: navBars([1000]) };
};

D['device-monitoring'] = (a) => {
  const live = `<rect x="1080" y="26" width="110" height="44" rx="22" fill="rgba(255,255,255,.2)"/>` + C(1106, 48, 9, '#ff6b6b') + T(1124, 58, 'Live', 28, { w: 600, fill: '#fff' });
  let s = '';
  const charts = [['Temperature', [52, 55, 50, 58, 54, 57, 53, 60, 56, 58, 55, 59, 57, 61, 58, 84, 92]], ['Pressure', [40, 44, 42, 46, 43, 47, 45, 44, 48, 46, 45, 49, 47, 46, 48, 47, 49]]];
  charts.forEach(([n, pts], i) => {
    const x = 40 + i * 610;
    s += R(x, 128, 590, 300) + T(x + 28, 180, n, 30, { w: 600, fill: INK2 });
    if (i === 0) s += `<path d="M${x + 28} 262H${x + 562}" stroke="#d13438" stroke-width="3" stroke-dasharray="12 10"/>`;
    s += `<polyline points="${line(pts, x + 28, 210, 534, 190, 100)}" fill="none" stroke="${i === 0 ? a : mix(a, 0.35)}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (i === 0) s += C(x + 562, 210 + 190 - 0.92 * 190, 12, '#d13438', ' stroke="#fff" stroke-width="5"');
  });
  for (let r = 0; r < 2; r++) for (let c = 0; c < 6; c++) {
    const x = 40 + c * 203, y = 452 + r * 162, alert = r === 0 && c === 2;
    if (alert) {
      s += R(x, y, 184, 146, { fill: BAD[0], stroke: '#d13438', sw: 4 }) + I('warn', x + 20, y + 20, 36, '#d13438', 2);
      s += T(x + 64, y + 52, 'Pump 7', 34, { w: 700, fill: BAD[1] }) + T(x + 20, y + 118, '92°C', 44, { w: 700, fill: BAD[1] });
    } else {
      s += R(x, y, 184, 146) + C(x + 34, y + 38, 10, '#2f9e44') + B(x + 56, y + 30, 100, 16, INK2) + B(x + 22, y + 96, [70, 90, 60, 80, 74, 66][c], 22, PH);
    }
  }
  return { title: 'Fabrikam devices', body: s, right: live };
};

D['web-analytics'] = (a) => {
  let s = R(40, 128, 1200, 316);
  s += T(72, 200, '12,480', 56, { w: 700 }) + T(270, 200, 'visitors', 32, { fill: INK2 });
  const pts = [40, 46, 42, 55, 50, 62, 58, 54, 66, 70, 64, 76, 72, 80, 86];
  const p = line(pts, 72, 232, 1136, 180, 100);
  s += `<polygon points="72,412 ${p} 1208,412" fill="${mix(a, 0.86)}"/><polyline points="${p}" fill="none" stroke="${a}" stroke-width="6" stroke-linejoin="round"/>`;
  s += R(40, 468, 700, 300) + T(72, 524, 'Top pages', 32, { w: 600 });
  [['/pricing', 1], ['/blog', 0.7], ['/docs', 0.48]].forEach(([n, f], i) => {
    const y = 556 + i * 66;
    s += `<rect x="64" y="${y}" width="${(652 * f).toFixed(0)}" height="54" rx="8" fill="${mix(a, 0.86)}"/>` + T(84, y + 38, n, 30, { w: 600 }) + B(612, y + 20, 80, 14, PH);
  });
  s += R(764, 468, 476, 300) + T(796, 524, 'Funnel', 32, { w: 600 });
  [['100%', 1], ['38%', 0.62], ['12%', 0.34]].forEach(([n, f], i) => {
    const y = 556 + i * 66;
    s += `<rect x="796" y="${y}" width="${(300 * f).toFixed(0)}" height="54" rx="8" fill="${i ? mix(a, 0.25 + i * 0.2) : a}"/>` + T(1208, y + 38, n, 30, { w: 700, a: 'end', fill: INK });
  });
  return { title: 'Contoso analytics', body: s, right: navBars([1000]) };
};

const jacket = (x, y, col) => `<path transform="translate(${x} ${y})" d="M-34 -58L-12 -66Q0 -54 12 -66L34 -58L62 8L44 18L34 -6V62H-34V-6L-44 18L-62 8Z" fill="${col}"/><path transform="translate(${x} ${y})" d="M0 -60V62" stroke="#fff" stroke-opacity=".5" stroke-width="3"/>`;
const cite = (x, y, n, a) => C(x, y, 22, a) + T(x, y + 10, n, 28, { w: 700, fill: '#fff', a: 'middle' });

D['product-docs-search'] = (a) => {
  let s = R(40, 128, 1200, 96, { stroke: '#aeb8c3', sw: 3 }) + I('search', 72, 154, 44, INK2, 1.8) + T(136, 190, 'waterproof jacket for hiking', 38);
  s += R(40, 248, 1200, 296, { fill: mix(a, 0.94), stroke: mix(a, 0.7) });
  s += I('sparkle', 72, 274, 40, a, 0, true) + T(128, 308, 'AI answer', 36, { w: 700, fill: a });
  s += B(72, 350, 620, 20, INK2) + cite(722, 360, '1', a) + B(72, 400, 860, 20, INK2) + cite(962, 410, '2', a);
  s += B(72, 450, 520, 20, INK2) + cite(622, 460, '3', a) + B(72, 500, 380, 18, PH);
  const cols = ['#3d7a6e', '#c4683a', '#5b6670'];
  [0, 1, 2].forEach((i) => {
    const x = 40 + i * 408;
    s += R(x, 568, 384, 200) + R(x + 16, 584, 150, 168, { rx: 8, fill: '#f1f3f5', stroke: false }) + jacket(x + 91, 668, cols[i]);
    s += cite(x + 200, 618, String(i + 1), a) + B(x + 190, 664, 160, 18, INK2) + B(x + 190, 700, 90, 18, PH);
  });
  return { title: 'Adventure Works', body: s, right: navBars([1000]) };
};

D['docs-chat'] = (a) => {
  let s = R(40, 128, 380, 640);
  s += T(68, 188, 'Documents', 32, { w: 700 });
  const docs = [['#c4314b', 1], ['#0f6cbd', 0], ['#c4314b', 0], ['#038387', 0], ['#0f6cbd', 0]];
  docs.forEach(([col, sel], i) => {
    const y = 216 + i * 92;
    if (sel) s += R(52, y, 356, 80, { rx: 10, fill: mix(a, 0.9), stroke: false });
    s += I('file', 70, y + 18, 44, col, 1.8) + B(128, y + 26, [180, 150, 200, 140, 170][i], 16, sel ? a : INK2) + B(128, y + 52, 90, 12, PH);
  });
  s += R(64, 690, 332, 56, { rx: 10, fill: '#fff', stroke: '#aeb8c3' }) + I('upload', 186, 702, 30, INK2, 1.8) + B(226, 712, 60, 12, PH);
  // chat
  const q = 'How many vacation days?', qw = tw(q, 34, 400) + 64;
  s += `<rect x="${1240 - qw}" y="140" width="${qw}" height="84" rx="20" fill="${a}"/>` + T(1240 - 32, 195, q, 34, { fill: '#fff', a: 'end' });
  s += av(474, 286, 26, '', mix(a, 0.3)) + I('sparkle', 460, 272, 28, '#fff', 0, true);
  s += R(520, 252, 720, 300, { rx: 20 });
  s += B(552, 290, 620, 20, INK2) + B(552, 334, 560, 20, INK2) + B(552, 378, 400, 20, INK2);
  s += pill(552, 446, 'Handbook p.4', { icon: 'file', size: 32, h: 60, bg: mix(a, 0.9), fg: a }).s;
  s += pill(552 + pill(0, 0, 'Handbook p.4', { icon: 'file', size: 32, h: 60 }).w + 16, 446, 'Benefits p.2', { icon: 'file', size: 32, h: 60, bg: mix(a, 0.9), fg: a }).s;
  s += R(440, 680, 800, 88, { rx: 14, stroke: '#aeb8c3' }) + B(472, 716, 260, 16, PH) + C(1194, 724, 28, a) + I('send', 1180, 710, 28, '#fff', 1.8);
  return { title: 'Contoso docs', body: s, right: barAvatar() };
};

D['recipe-box'] = (a) => {
  let s = R(40, 128, 1200, 96, { stroke: '#aeb8c3', sw: 3 }) + I('search', 72, 154, 44, INK2, 1.8) + T(136, 190, 'something with chickpeas and spinach', 36);
  s += I('sparkle', 1188, 156, 36, a, 0, true);
  const dish = [
    ['Chickpea curry', ['#e0a43a', '#d0782f', '#6a9a3c', '#e8c27a']],
    ['Spinach salad', ['#5f9a3e', '#8cbf5a', '#e3c35a', '#c74a3a']],
    ['Falafel bowl', ['#b5793c', '#6a9a3c', '#e8d2a6', '#d0782f']],
  ];
  dish.forEach(([n, cs], i) => {
    const x = 40 + i * 408, cx = x + 192, cy = 410;
    s += R(x, 252, 384, 516) + `<path d="M${x + 12} 264H${x + 372}V540H${x + 12}Z" fill="#f6efe6"/>`;
    s += C(cx, cy, 112, '#fff', ` stroke="#e6dccd" stroke-width="4"`) + C(cx, cy, 84, cs[3]);
    s += C(cx - 32, cy - 22, 26, cs[0]) + C(cx + 30, cy - 30, 22, cs[1]) + C(cx + 22, cy + 30, 28, cs[2]) + C(cx - 30, cy + 34, 20, cs[1]) + C(cx + 2, cy + 2, 16, cs[0]);
    s += T(x + 28, 604, n, 36, { w: 700 }) + B(x + 28, 634, 200, 16, PH);
    s += pill(x + 28, 680, '', { width: 150, h: 48, bg: mix(a, 0.9) }).s + B(x + 50, 696, 106, 16, mix(a, 0.5));
  });
  return { title: 'Recipe box', body: s, right: navBars([1000]) };
};

D['data-agent'] = (a) => {
  let s = R(40, 128, 520, 640);
  s += T(72, 188, 'Roles', 34, { w: 700 });
  // permission header icons
  const colX = [330, 410, 490];
  ['eye', 'pencil', 'trash'].forEach((n, i) => (s += I(n, colX[i] - 18, 214, 36, INK2, 1.6)));
  const roles = [['Reader', [1, 0, 0]], ['Editor', [1, 1, 0]]];
  roles.forEach(([n, p], r) => {
    const y = 270 + r * 96;
    s += `<path d="M64 ${y}H536" stroke="${LINE}" stroke-width="2"/>` + T(72, y + 62, n, 36, { w: 600 });
    p.forEach((v, i) => (s += v ? C(colX[i], y + 48, 22, OK[1]) + I('check', colX[i] - 14, y + 34, 28, '#fff', 2.6) : C(colX[i], y + 48, 22, PH2) + I('x', colX[i] - 12, y + 36, 24, '#8a949e', 2.4)));
  });
  s += `<path d="M64 462H536" stroke="${LINE}" stroke-width="2"/>`;
  [0, 1, 2].forEach((i) => (s += I('table', 72, 494 + i * 84, 40, a, 1.6) + B(130, 506 + i * 84, [150, 190, 130][i], 18, INK2) + B(400, 508 + i * 84, 110, 14, PH)));
  // chat
  s += av(624, 166, 28, '', a) + I('bot', 608, 150, 32, '#fff', 1.6);
  s += R(668, 128, 572, 236, { rx: 18 }) + T(700, 186, 'Read 12 orders', 34, { w: 600 });
  s += R(700, 212, 508, 124, { rx: 8, fill: '#f6f8fa' }) + [0, 1, 2].map((i) => B(724, 234 + i * 34, 200, 14, PH) + B(980, 234 + i * 34, 90, 14, PH)).join('');
  const q = 'Delete order 1042', qw = tw(q, 34, 400) + 64;
  s += `<rect x="${1240 - qw}" y="396" width="${qw}" height="84" rx="20" fill="${mix(a, 0.88)}"/>` + T(1208, 451, q, 34, { a: 'end' });
  s += av(624, 554, 28, '', a) + I('bot', 608, 538, 32, '#fff', 1.6);
  s += R(668, 512, 400, 92, { rx: 18, fill: BAD[0], stroke: '#e8a1a8' }) + I('lock', 696, 538, 40, BAD[1], 1.8) + T(752, 572, 'Refused', 40, { w: 700, fill: BAD[1] });
  s += B(700, 636, 360, 16, PH);
  return { title: 'Data agent', body: s, right: barAvatar() };
};

const verb = (x, y, v) => {
  const k = v === 'GET' ? ['#dbe7f3', '#24507c'] : v === 'POST' ? OK : ['#efe4f5', '#6b2c91'];
  return pill(x, y, v, { bg: k[0], fg: k[1], size: 28, h: 50, rx: 8, width: v === 'GraphQL' ? 150 : 104, w: 700 });
};

D['instant-api'] = (a) => {
  let s = R(40, 128, 440, 640);
  s += I('db', 68, 156, 40, a, 1.6) + T(124, 188, 'Tables', 34, { w: 700 });
  ['Product', 'Customer', 'Order'].forEach((n, i) => {
    const y = 226 + i * 104;
    s += R(64, y, 392, 84, { rx: 10, fill: '#f6f8fa' }) + I('table', 88, y + 22, 40, a, 1.6) + T(148, y + 55, n, 34, { w: 600 });
  });
  s += R(64, 538, 392, 84, { rx: 10, fill: '#f6f8fa' }) + I('table', 88, 560, 40, '#9aa5b1', 1.6) + B(148, 572, 140, 16, PH);
  s += C(520, 448, 32, a) + I('arrow', 503, 431, 34, '#fff', 2.2);
  s += R(560, 128, 680, 640);
  s += I('bolt', 588, 156, 40, a, 1.6) + T(644, 188, 'Endpoints', 34, { w: 700 });
  const eps = [['GET', '/api/Product'], ['GET', '/api/Customer'], ['GraphQL', '/graphql']];
  eps.forEach(([v, p], i) => {
    const y = 226 + i * 104, vp = verb(604, y + 17, v);
    s += R(584, y, 632, 84, { rx: 10, fill: '#f6f8fa' }) + vp.s + T(604 + vp.w + 24, y + 54, p, 32, { w: 600 });
  });
  s += R(584, 538, 632, 206, { rx: 10, fill: '#f6f8fa' }) + pill(604, 556, '200', { bg: OK[0], fg: OK[1], size: 28, h: 46 }).s;
  s += [0, 1, 2].map((i) => B(636, 624 + i * 34, 120, 14, mix(a, 0.5)) + B(780, 624 + i * 34, [180, 140, 200][i], 14, PH)).join('');
  return { title: 'Contoso API', body: s, right: barAvatar() };
};

D['python-api'] = (a) => {
  const pw = pill(1240, 22, 'Passwordless', { a: 'end', icon: 'key', size: 32, h: 52, bg: 'rgba(255,255,255,.2)', fg: '#fff' }).s;
  let s = '';
  // expanded row
  s += R(40, 128, 1200, 420, { stroke: a, sw: 3 });
  let v = verb(72, 150, 'GET');
  s += v.s + T(72 + v.w + 24, 186, '/tasks', 36, { w: 600 }) + B(400, 168, 260, 16, PH) + I('chev', 1180, 156, 36, INK2, 2);
  s += `<path d="M42 224H1238" stroke="${LINE}" stroke-width="2"/>`;
  s += T(72, 282, 'Response', 30, { w: 600, fill: INK2 }) + pill(232, 248, '200', { bg: OK[0], fg: OK[1], size: 28, h: 48 }).s;
  s += R(72, 320, 1136, 200, { rx: 10, fill: '#f6f8fa' });
  [['{', 0], ['k', 1], ['k', 1], ['}', 0]].forEach(([t, d], i) => { const y = 356 + i * 42; s += t === 'k' ? B(140, y - 12, 120, 16, mix(a, 0.45)) + B(284, y - 12, [0, 240, 170][i], 16, PH) : T(104, y + 10, t, 32, { w: 600, fill: '#8a949e' }); });
  // collapsed rows
  [['POST', '/tasks'], ['POST', '/tasks/{id}/complete']].forEach(([vv, p], i) => {
    const y = 572 + i * 102;
    v = verb(72, y + 20, vv);
    s += R(40, y, 1200, 90) + v.s + T(72 + v.w + 24, y + 57, p, 34, { w: 600 }) + I('chev', 1180, y + 27, 36, INK2, 2);
  });
  return { title: 'Tasks API', body: s, right: pw };
};

D['serverless-api'] = (a) => {
  let s = R(40, 128, 560, 640);
  s += C(92, 194, 34, a) + I('bolt', 72, 174, 40, '#fff', 1.8) + T(144, 208, 'GetTasks', 42, { w: 700 });
  s += `<path d="M64 260H576" stroke="${LINE}" stroke-width="2"/>`;
  s += pill(72, 290, 'HTTP', { size: 28, h: 50, rx: 8, bg: SOFT, fg: INK2, w: 700 }).s + T(200, 326, 'GET /api/tasks', 32, { w: 600 });
  s += `<path d="M320 366V410M304 394l16 16 16-16" fill="none" stroke="#9aa5b1" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
  s += R(64, 430, 512, 170, { fill: mix(a, 0.9), stroke: mix(a, 0.55), sw: 3 });
  s += I('db', 92, 460, 48, a, 1.6) + T(160, 496, 'SQL input', 34, { w: 700, fill: a }) + T(160, 554, 'dbo.Tasks', 32, { fill: INK });
  s += B(72, 640, 300, 16, PH) + B(72, 680, 220, 16, PH2);
  s += C(640, 448, 30, a) + I('arrow', 624, 432, 32, '#fff', 2.2);
  s += R(680, 128, 560, 640);
  s += pill(712, 152, '200 OK', { bg: OK[0], fg: OK[1], size: 30, h: 52 }).s + T(1208, 188, 'JSON', 30, { w: 600, fill: INK2, a: 'end' });
  s += `<path d="M682 228H1238" stroke="${LINE}" stroke-width="2"/>`;
  const rows = [['[', 0], ['{', 1], ['k', 2], ['k', 2], ['k', 2], ['},', 1], ['{', 1], ['k', 2], ['k', 2]];
  rows.forEach(([t, d], i) => {
    const y = 268 + i * 54, x = 716 + d * 36;
    s += t === 'k' ? B(x, y - 14, 120, 16, mix(a, 0.45)) + B(x + 140, y - 14, [200, 120, 80, 160, 100, 180, 90, 150, 110][i], 16, PH) : T(x, y + 6, t, 34, { w: 600, fill: '#8a949e' });
  });
  return { title: 'Tasks functions', body: s, right: barAvatar() };
};

D['saas-starter'] = (a) => {
  let s = R(40, 128, 520, 640);
  s += R(72, 168, 56, 56, { rx: 14, fill: a, stroke: false }) + T(72, 296, 'Sign in', 52, { w: 700 });
  s += B(72, 330, 260, 16, PH);
  s += B(72, 388, 100, 14, PH) + R(72, 414, 456, 72, { rx: 10, stroke: '#aeb8c3' }) + B(96, 442, 220, 16, INK2);
  s += btn(72, 510, 456, 80, 'Continue', a, 34);
  s += `<path d="M72 628H528" stroke="${LINE}" stroke-width="2"/>`;
  s += R(72, 664, 456, 72, { rx: 10, stroke: '#aeb8c3' }) + I('key', 210, 682, 36, INK2, 1.8) + B(262, 692, 120, 16, INK2);
  // org switcher
  s += R(600, 128, 640, 84, { stroke: a, sw: 3 }) + R(624, 148, 44, 44, { rx: 10, fill: mix(a, 0.8), stroke: false }) + I('building', 630, 154, 32, a, 1.6);
  s += T(688, 184, 'Contoso', 34, { w: 700 }) + I('chev', 1184, 152, 36, INK2, 2);
  s += shadow(600, 222, 640, 180) + R(600, 222, 640, 180);
  [['Fabrikam', '#8764b8'], ['Litware', '#038387']].forEach(([n, c], i) => {
    const y = 236 + i * 80;
    s += R(624, y + 14, 40, 40, { rx: 10, fill: mix(c, 0.75), stroke: false }) + T(688, y + 46, n, 32, { w: 600 });
  });
  s += R(600, 426, 640, 342);
  s += T(632, 482, 'Members', 34, { w: 700 });
  [['Owner', 0], ['Admin', 1], ['Member', 2]].forEach(([r, c], i) => {
    const y = 506 + i * 84;
    s += `<path d="M624 ${y}H1216" stroke="${LINE}" stroke-width="2"/>` + av(664, y + 42, 26, '', AVC[c + 2]) + B(708, y + 26, [180, 150, 200][i], 16, INK2) + B(708, y + 52, 120, 12, PH);
    s += pill(1208, y + 17, r, { a: 'end', size: 30, h: 50, bg: i === 0 ? mix(a, 0.85) : SOFT, fg: i === 0 ? a : INK2, width: 140 }).s;
  });
  return { title: 'Proseware', body: s, right: barAvatar() };
};

// ---------- write ----------
const sizes = [];
for (const item of catalog.items) {
  const fn = D[item.id];
  if (!fn) throw new Error('no design for ' + item.id);
  const acc = ACC[item.category];
  const { title, body, right } = fn(acc);
  const svg = frame(item, acc, title, body, right) + '\n';
  if (/\u2014/.test(svg)) throw new Error('em dash in ' + item.id);
  writeFileSync(join(outDir, item.id + '.svg'), svg);
  sizes.push(`${item.id} ${svg.length}`);
}
console.log(sizes.join('\n'));
