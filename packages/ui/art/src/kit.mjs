/**
 * Shapes shared by the tool icons and the toolbox illustrations: one light from the top left,
 * soft gel colours, white paper. Everything returns SVG strings; gradients are collected per picture.
 */

/** Hue families: [light, main, deep]. White on `main` is ≥ 3:1. */
export const HUE = {
  cobalt: ["#8FACFF", "#3D68FF", "#1F45D8"],
  violet: ["#B9A1FF", "#7A5AF8", "#5B35D9"],
  emerald: ["#5FDDA5", "#12A671", "#067647"],
  coral: ["#FFA08C", "#F6523F", "#C9271A"],
  amber: ["#FFD36B", "#F79A0B", "#C26406"],
  pink: ["#FFA9D2", "#E63B9B", "#B91C74"],
  teal: ["#6FE3D6", "#0FA396", "#0B6E66"],
  sky: ["#8ED6FF", "#1295E0", "#0668A8"],
  ink: ["#B7C0CE", "#667085", "#3B4658"],
};

let seq = 0;
/** One picture's definitions. */
export class Defs {
  constructor() {
    this.list = [];
    this.prefix = `a${(seq++).toString(36)}`;
    this.n = 0;
  }
  add(make) {
    const id = `${this.prefix}${this.n++}`;
    this.list.push(make(id));
    return id;
  }
  /** Linear gradient, light at the top left. `stops`: colours or [offset, colour, opacity]. */
  lin(stops, x1 = 0, y1 = 0, x2 = 1, y2 = 1) {
    const s = stops
      .map((c, i) => (Array.isArray(c) ? `<stop offset="${c[0]}" stop-color="${c[1]}" stop-opacity="${c[2] ?? 1}"/>` : `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`))
      .join("");
    return `url(#${this.add((id) => `<linearGradient id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${s}</linearGradient>`)})`;
  }
  rad(stops, cx = 0.5, cy = 0.5, r = 0.5) {
    const s = stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a ?? 1}"/>`).join("");
    return `url(#${this.add((id) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r="${r}">${s}</radialGradient>`)})`;
  }
  gel(hue) {
    const [a, b, c] = HUE[hue];
    return this.lin([[0, a], [0.5, b], [1, c]]);
  }
  shadow(color = "#101828", dy = 2, blur = 2.4, op = 0.22) {
    return `url(#${this.add((id) => `<filter id="${id}" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="${dy}" stdDeviation="${blur}" flood-color="${color}" flood-opacity="${op}"/></filter>`)})`;
  }
  clip(shape) {
    return `url(#${this.add((id) => `<clipPath id="${id}">${shape}</clipPath>`)})`;
  }
  toString() {
    return `<defs>${this.list.join("")}</defs>`;
  }
}

export const f = (n) => +n.toFixed(2);

export function rr(x, y, w, h, r, attrs = "") {
  return `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(r)}" ${attrs}/>`;
}

/** Sheet outline with a folded top-right corner. */
export function sheetPath(x, y, w, h, r, fold) {
  return `M${f(x + r)} ${f(y)}H${f(x + w - fold)}L${f(x + w)} ${f(y + fold)}V${f(y + h - r)}a${r} ${r} 0 0 1 -${r} ${r}H${f(x + r)}a${r} ${r} 0 0 1 -${r} -${r}V${f(y + r)}a${r} ${r} 0 0 1 ${r} -${r}Z`;
}

/** Coloured document with a folded corner. */
export function doc(d, x, y, w, h, hue, { r = 7, fold = 15, shadow = true } = {}) {
  const [a, , c] = HUE[hue];
  return `<g ${shadow ? `filter="${d.shadow(c, 2.5, 2.6, 0.3)}"` : ""}><path d="${sheetPath(x, y, w, h, r, fold)}" fill="${d.gel(hue)}"/></g>
<path d="M${f(x + w - fold)} ${f(y)}V${f(y + fold - 4)}a4 4 0 0 0 4 4H${f(x + w)}Z" fill="${a}" opacity=".95"/>
<path d="M${f(x + r)} ${f(y + 0.8)}H${f(x + w - fold)}" stroke="#fff" stroke-opacity=".45" stroke-width="1.4" stroke-linecap="round"/>`;
}

/** White paper with a soft shadow. */
export function paper(d, x, y, w, h, { r = 6, fold = 0, shade = "#22356B", op = 0.34, fill } = {}) {
  const tone = fill ?? d.lin([[0, "#FFFFFF"], [0.55, "#F1F5FE"], [1, "#DCE6FB"]], 0, 0, 0.35, 1);
  const body = fold ? `<path d="${sheetPath(x, y, w, h, r, fold)}" fill="${tone}"/>` : rr(x, y, w, h, r, `fill="${tone}"`);
  return `<g filter="${d.shadow(shade, 2, 2.2, op)}">${body}</g>${fold ? `<path d="M${f(x + w - fold)} ${f(y)}V${f(y + fold - 3)}a3 3 0 0 0 3 3H${f(x + w)}Z" fill="#B9C9EE"/>` : ""}`;
}

/** Bars of "text": `rows` = [width, …] in units. */
export function bars(x, y, rows, { gap = 8, h = 4, color = "#AFC0E4", op = 1 } = {}) {
  return rows.map((w, i) => (Array.isArray(w) ? rr(x + w[0], y + i * gap, w[1], h, h / 2, `fill="${w[2] ?? color}" opacity="${op}"`) : rr(x, y + i * gap, w, h, h / 2, `fill="${color}" opacity="${op}"`))).join("");
}

/** Four-pointed sparkle. */
export function spark(cx, cy, r, fill = "#fff", op = 1) {
  const k = r * 0.26;
  return `<path d="M${f(cx)} ${f(cy - r)}C${f(cx + k * 0.55)} ${f(cy - k)} ${f(cx + k)} ${f(cy - k * 0.55)} ${f(cx + r)} ${f(cy)}C${f(cx + k)} ${f(cy + k * 0.55)} ${f(cx + k * 0.55)} ${f(cy + k)} ${f(cx)} ${f(cy + r)}C${f(cx - k * 0.55)} ${f(cy + k)} ${f(cx - k)} ${f(cy + k * 0.55)} ${f(cx - r)} ${f(cy)}C${f(cx - k)} ${f(cy - k * 0.55)} ${f(cx - k * 0.55)} ${f(cy - k)} ${f(cx)} ${f(cy - r)}Z" fill="${fill}" opacity="${op}"/>`;
}

export function stroke(path, color, width, extra = "") {
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;
}

/** Round badge with a soft shadow, contents drawn around its centre. */
export function badge(d, cx, cy, r, hue, inner) {
  return `<g filter="${d.shadow(HUE[hue][2], 1.6, 1.8, 0.35)}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${d.gel(hue)}"/></g><g transform="translate(${cx} ${cy})">${inner}</g>`;
}

/** Pencil / pen lying at `angle`, tip at (x, y), length `len`. */
export function pen(d, x, y, len, angle, hue = "amber", w = 9) {
  const [a, b, c] = HUE[hue];
  return `<g transform="translate(${x} ${y}) rotate(${angle})" filter="${d.shadow("#1F2B4D", 1.6, 1.6, 0.26)}">
<path d="M0 0L${f(w * 1.25)} ${f(-w / 2)}V${f(w / 2)}Z" fill="#FFE7C2"/><path d="M0 0L${f(w * 0.5)} ${f(-w * 0.2)}V${f(w * 0.2)}Z" fill="#27324A"/>
<rect x="${f(w * 1.2)}" y="${f(-w / 2)}" width="${f(len - w * 2.1)}" height="${w}" fill="${d.lin([a, b, c], 0, 0, 0, 1)}"/>
<rect x="${f(len - w * 0.95)}" y="${f(-w / 2)}" width="${f(w * 0.95)}" height="${w}" rx="${f(w * 0.28)}" fill="${d.lin(["#FF9FB0", "#E8506A"], 0, 0, 0, 1)}"/>
<rect x="${f(len - w * 1.15)}" y="${f(-w / 2)}" width="${f(w * 0.3)}" height="${w}" fill="#DDE4F2"/></g>`;
}

/** Magnifier: lens centre, radius, handle towards the lower right. */
export function lens(d, cx, cy, r, hue = "cobalt", glass = 0.35) {
  const k = r * 0.72;
  return `<g filter="${d.shadow("#1F2B4D", 1.8, 2, 0.28)}">${stroke(`M${f(cx + k)} ${f(cy + k)}L${f(cx + k + r * 0.72)} ${f(cy + k + r * 0.72)}`, HUE[hue][2], r * 0.42)}
<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" fill-opacity="${glass}" stroke="${d.gel(hue)}" stroke-width="${f(r * 0.3)}"/></g>
${stroke(`M${f(cx - r * 0.5)} ${f(cy - r * 0.12)}A${f(r * 0.52)} ${f(r * 0.52)} 0 0 1 ${f(cx - r * 0.08)} ${f(cy - r * 0.5)}`, "#fff", r * 0.13, 'opacity=".9"')}`;
}

/** Head-and-shoulders portrait inside a box (clipped by the caller). */
export function person(cx, cy, s, { skin = "#FFD9BD", hair = "#2B3350", shirt = "#FFFFFF", jacket = null } = {}) {
  return `<g transform="translate(${cx} ${cy}) scale(${s})">
<path d="M-17 30C-17 17 -9 12.5 0 12.5S17 17 17 30Z" fill="${jacket ?? shirt}"/>${jacket ? `<path d="M-5.5 12.8L0 21L5.5 12.8Z" fill="#fff"/>` : ""}
<rect x="-3.8" y="6" width="7.6" height="9" rx="3.6" fill="#F2BE9C"/><circle cx="0" cy="0" r="9.4" fill="${skin}"/>
<path d="M-10 0C-11 -9.5 -4.5 -13 0.5 -13C7 -13 11 -8.6 10 0.4C8.7 -2.8 7.3 -4.6 5.6 -5.6C1.6 -3.4 -5 -3.2 -7.6 -4.4C-8.8 -3.2 -9.5 -1.8 -10 0Z" fill="${hair}"/></g>`;
}

export const text = (s, x, y, size, fill = "#fff", { weight = 800, anchor = "middle", family = "Inter, 'SF Pro Display', 'Helvetica Neue', Arial, 'PingFang TC', sans-serif", extra = "" } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" font-family="${family}" ${extra}>${s}</text>`;
