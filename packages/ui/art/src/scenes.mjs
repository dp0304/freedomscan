/**
 * Toolbox scenes: what a tool gives you, in miniature. Transparent, laid over tinted cards.
 * `tall` 360 × 210 (title above), `wide` 190 × 150 (title left), `third` 220 × 160 (title above).
 */
import { badge, bars, doc, f, HUE, lens, paper, pen, person, rr, spark, stroke, text } from "./kit.mjs";

const LINE = "#B7C5E3";
const DARK = "#5E6E93";
const at = (x, y, r, inner, s = 1) => `<g transform="translate(${x} ${y}) rotate(${r}) scale(${s})">${inner}</g>`;
const check = (s = 1, c = "#fff", w = 3) => stroke(`M${-5 * s} ${0.4 * s}L${-1.4 * s} ${4 * s}L${5.4 * s} ${-3.8 * s}`, c, w);
const corners = (x, y, w, h, l, color, width) =>
  stroke(`M${x} ${y + l}V${y + 6}a6 6 0 0 1 6 -6H${x + l}M${x + w - l} ${y}H${x + w - 6}a6 6 0 0 1 6 6V${y + l}M${x + w} ${y + h - l}V${y + h - 6}a6 6 0 0 1 -6 6H${x + w - l}M${x + l} ${y + h}H${x + 6}a6 6 0 0 1 -6 -6V${y + h - l}`, color, width);

/** A sheet with a heading and paragraphs of varied line lengths. */
function sheet(d, x, y, w, h, { head = 0.5, rows = 6, r = 5, pad = 0.12, headColor = DARK, line = LINE, gap, lh } = {}) {
  const px = w * pad;
  const inner = w - px * 2;
  const g = gap ?? (h - px * 2 - h * 0.12) / rows;
  const t = lh ?? Math.max(2, g * 0.36);
  const len = [1, 0.92, 1, 0.64, 1, 0.96, 0.78, 1, 0.9, 0.5];
  return `${paper(d, x, y, w, h, { r })}${head ? rr(x + px, y + px, inner * head, t * 1.55, t * 0.7, `fill="${headColor}"`) : ""}${Array.from({ length: rows }, (_, i) => rr(x + px, y + px + h * 0.12 + i * g, inner * len[i % len.length], t, t / 2, `fill="${line}"`)).join("")}`;
}

function idCard(d, x, y, w, hue = "teal", back = false) {
  const h = w * 0.63;
  const u = w / 100;
  const body = `<g filter="${d.shadow(HUE[hue][2], 3 * u, 4 * u, 0.3)}">${rr(x, y, w, h, 5 * u, `fill="${d.lin(["#FFFFFF", "#E9F7F5"], 0, 0, 1, 1)}"`)}</g>`;
  if (back)
    return `${body}<circle cx="${x + 20 * u}" cy="${y + 20 * u}" r="${10 * u}" fill="${d.gel("coral")}"/>${stroke(`M${x + 14 * u} ${y + 21 * u}H${x + 26 * u}M${x + 20 * u} ${y + 15 * u}V${y + 26 * u}`, "#fff", 2.6 * u)}${rr(x + 36 * u, y + 13 * u, 50 * u, 6 * u, 3 * u, `fill="${HUE[hue][2]}"`)}${rr(x + 36 * u, y + 24 * u, 38 * u, 5 * u, 2.5 * u, `fill="${HUE[hue][0]}"`)}${rr(x + 12 * u, y + 42 * u, 30 * u, 4 * u, 2 * u, `fill="${LINE}"`)}${rr(x + 48 * u, y + 42 * u, 40 * u, 4 * u, 2 * u, `fill="${LINE}"`)}${rr(x + 12 * u, y + 51 * u, 52 * u, 4 * u, 2 * u, `fill="${LINE}"`)}`;
  const px = x + 66 * u;
  const py = y + 10 * u;
  return `${body}${[0, 1, 2, 3].map((i) => rr(x + 9 * u, y + (12 + i * 9.4) * u, 8 * u, 3.8 * u, 1.9 * u, `fill="${HUE[hue][0]}"`) + rr(x + 21 * u, y + (12 + i * 9.4) * u, [24, 18, 36, 30][i] * u, 3.8 * u, 1.9 * u, `fill="${DARK}"`)).join("")}${rr(x + 9 * u, y + 52 * u, 58 * u, 4.6 * u, 2.3 * u, `fill="${HUE[hue][1]}"`)}${rr(px, py, 25 * u, 32 * u, 3 * u, `fill="${d.lin(["#CDEBFF", "#9CCBF7"], 0, 0, 0, 1)}"`)}<g clip-path="${d.clip(rr(px, py, 25 * u, 32 * u, 3 * u))}">${person(px + 12.5 * u, py + 15 * u, 0.86 * u, { jacket: "#2B3A63" })}</g>`;
}

const seal = (cx, cy, r, op = 0.88) =>
  `<g opacity="${op}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${HUE.coral[1]}" stroke-width="${f(r * 0.13)}"/><path d="${star(cx, cy, r * 0.42)}" fill="${HUE.coral[1]}"/>${stroke(`M${f(cx - r * 0.62)} ${f(cy + r * 0.12)}A${f(r * 0.66)} ${f(r * 0.66)} 0 1 1 ${f(cx + r * 0.62)} ${f(cy + r * 0.12)}`, HUE.coral[1], r * 0.12, `stroke-dasharray="${f(r * 0.16)} ${f(r * 0.2)}"`)}</g>`;
function star(cx, cy, r) {
  let p = "";
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const k = i % 2 ? r * 0.4 : r;
    p += `${i ? "L" : "M"}${f(cx + Math.cos(a) * k)} ${f(cy + Math.sin(a) * k)}`;
  }
  return `${p}Z`;
}

function mountains(d, x, y, w, h, hues = ["sky", "emerald"], r = 6) {
  const clip = d.clip(rr(x, y, w, h, r));
  return `<g clip-path="${clip}">${rr(x, y, w, h, 0, `fill="${d.lin([HUE[hues[0]][0], "#E4F4FF"], 0, 0, 0, 1)}"`)}<circle cx="${f(x + w * 0.74)}" cy="${f(y + h * 0.28)}" r="${f(h * 0.12)}" fill="#FFF6D6"/><path d="M${x} ${f(y + h)}V${f(y + h * 0.7)}L${f(x + w * 0.34)} ${f(y + h * 0.34)}L${f(x + w * 0.7)} ${f(y + h)}Z" fill="${HUE[hues[1]][0]}"/><path d="M${f(x + w * 0.3)} ${f(y + h)}L${f(x + w * 0.68)} ${f(y + h * 0.5)}L${x + w} ${f(y + h * 0.86)}V${y + h}Z" fill="${HUE[hues[1]][1]}"/></g>`;
}

const qr = (x, y, s, c) => {
  const m = ["111010111", "101001101", "111010111", "000101000", "110110101", "010001110", "111011001", "101010110", "111001011"];
  return m.map((r, j) => [...r].map((v, i) => (v === "1" ? rr(x + i * s, y + j * s, s * 0.95, s * 0.95, s * 0.2, `fill="${c}"`) : "")).join("")).join("");
};

function table(d, x, y, w, rows, cols, { rh = 13, head = "emerald", accent = -1 } = {}) {
  const h = rows * rh;
  const cw = w / cols;
  let s = `${rr(x, y, w, h, 3, 'fill="#fff"')}<path d="M${x} ${y + 3}a3 3 0 0 1 3 -3H${x + w - 3}a3 3 0 0 1 3 3V${y + rh}H${x}Z" fill="${HUE[head][1]}"/>`;
  for (let i = 1; i < rows; i++) s += stroke(`M${x} ${y + i * rh}H${x + w}`, "#CFE0E0", 1);
  for (let i = 1; i < cols; i++) s += stroke(`M${f(x + i * cw)} ${y}V${y + h}`, "#CFE0E0", 1);
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const l = [0.62, 0.44, 0.54, 0.36, 0.58][(i * 2 + j * 3) % 5] * cw;
      s += rr(x + i * cw + cw * 0.14, y + j * rh + rh * 0.36, l, rh * 0.28, rh * 0.14, `fill="${j === 0 ? "#fff" : i === accent ? HUE.coral[1] : "#9DB2C9"}"`);
    }
  return `${s}${rr(x, y, w, h, 3, `fill="none" stroke="${HUE[head][0]}" stroke-width="1.2"`)}`;
}

/** An address field with a chain link in it. */
const address = (d, x, y, w) =>
  `${rr(x, y, w, 27, 8, `fill="#EAF0FF" stroke="${HUE.cobalt[0]}" stroke-width="2"`)}${stroke(`M${x + 12} ${y + 9.5}H${x + 10.5}a4 4 0 0 0 0 8H${x + 12}M${x + 17} ${y + 9.5}H${x + 18.5}a4 4 0 0 1 0 8H${x + 17}M${x + 11.5} ${y + 13.5}H${x + 17.5}`, HUE.cobalt[1], 2.6)}${rr(x + 30, y + 10.5, w - 42, 6, 3, `fill="${HUE.cobalt[0]}"`)}`;

/** id → [kind, draw] */
/** A form of 214 × 292: heading, text, table, signature and seal. */
function demoPage(d, clean) {
  const c = clean
    ? { paper: d.lin(["#FFFFFF", "#F7FAFF"], 0, 0, 0.3, 1), title: "#1F2C52", sub: HUE.cobalt[0], text: "#A3B3D8", head: HUE.cobalt[1], rule: "#C9D6F2", cell: "#A9B9DD", ink: HUE.cobalt[1], seal: HUE.coral[1] }
    : { paper: d.lin(["#EFE4CE", "#D8CAAE", "#B3A17F"], 0, 0, 1, 1), title: "#5C5143", sub: "#8D8A86", text: "#9C8D74", head: "#66708F", rule: "#B4A588", cell: "#9C8D74", ink: "#52619A", seal: "#B4624F" };
  const cell = (x, y, w) => rr(x, y, w, 5, 2.5, `fill="${c.cell}"`);
  return `${rr(0, 0, 214, 292, 5, `fill="${c.paper}"`)}
${rr(22, 24, 104, 13, 6.5, `fill="${c.title}"`)}${rr(22, 45, 64, 7, 3.5, `fill="${c.sub}"`)}
${bars(22, 68, [170, 158, 170, 106], { gap: 14, h: 6.4, color: c.text })}
${rr(22, 128, 170, 68, 4, `fill="${clean ? "#FFFFFF" : "none"}" stroke="${c.rule}" stroke-width="1.6"`)}<path d="M22 146V132a4 4 0 0 1 4-4H188a4 4 0 0 1 4 4V146Z" fill="${c.head}"/>
${[163, 179.5].map((y) => `<path d="M22 ${y}H192" stroke="${c.rule}" stroke-width="1.4"/>`).join("")}${[82, 137].map((x) => `<path d="M${x} 146V196" stroke="${c.rule}" stroke-width="1.4"/>`).join("")}
${[30, 90, 145].map((x, i) => rr(x, 134.4, [34, 30, 32][i], 5, 2.5, `fill="#fff" opacity="${clean ? 1 : 0.62}"`)).join("")}
${cell(30, 152, 26)}${cell(90, 152, 34)}${cell(145, 152, 30)}${cell(30, 168.6, 34)}${cell(90, 168.6, 22)}${cell(145, 168.6, 36)}${cell(30, 185, 29)}${cell(90, 185, 30)}${cell(145, 185, 24)}
${bars(22, 212, [92, 78], { gap: 14, h: 6.4, color: c.text })}
${stroke("M24 262C32 246 38 246 37 256S48 252 53 250 58 260 68 252 80 250 87 254 96 258 104 250", c.ink, 3)}<g transform="translate(160 240)"><circle r="21.5" fill="none" stroke="${c.seal}" stroke-width="3"/><circle r="15" fill="none" stroke="${c.seal}" stroke-width="1.6" stroke-dasharray="4 3.4"/><path d="M0 -8.6L2.5 -2.9L8.5 -2.5L3.9 1.5L5.3 7.4L0 4.2L-5.3 7.4L-3.9 1.5L-8.5 -2.5L-2.5 -2.9Z" fill="${c.seal}"/></g>
${clean ? "" : `<g clip-path="${d.clip(rr(0, 0, 214, 292, 5))}"><path d="M112 -6H224V300H150C186 214 158 92 112 -6Z" fill="${d.lin([[0, "#20140B", 0.44], [1, "#20140B", 0.16]], 1, 0, 0.2, 1)}"/><path d="M0 0H60L0 120Z" fill="#FFF7E4" opacity=".22"/></g>`}`;
}

export const scenes = {
  // Tall ------------------------------------------------------------------------------------
  id_card: ["tall", (d) => `${paper(d, 116, 14, 146, 206, { r: 8 })}${idCard(d, 132, 32, 114)}${idCard(d, 132, 118, 114, "teal", true)}${corners(120, 20, 138, 96, 22, HUE.teal[1], 5)}${badge(d, 262, 150, 21, "teal", text("1:1", 0, 5.6, 15))}`],
  /** An open passport on the sheet it will be printed on, in its real size. */
  passport: ["tall", (d) => {
    const [x, y, w, h] = [130, 26, 118, 76];
    const globe = `<g opacity=".5" fill="none" stroke="${HUE.sky[1]}" stroke-width="2.4"><circle cx="189" cy="60" r="19"/><path d="M170 60H208M189 41C178 52 178 68 189 79M189 41C200 52 200 68 189 79M173 49.6H205M173 70.4H205"/></g>`;
    return `${paper(d, 116, 14, 146, 206, { r: 8 })}<g filter="${d.shadow(HUE.sky[2], 3, 4, 0.3)}">${rr(x, y, w, h * 2, 8, `fill="${d.lin(["#EAF7FF", "#CDEBFD"], 0, 0, 0.5, 1)}"`)}</g>${globe}
${rr(x, y + h - 7, w, 7, 0, `fill="${d.lin([[0, "#0668A8", 0], [1, "#0668A8", 0.16]], 0, 0, 0, 1)}"`)}${stroke(`M${x} ${y + h}H${x + w}`, "#8FC8EA", 1.6)}
${rr(x + 9, y + h + 9, 32, 41, 4, `fill="${d.lin(["#9ED2F6", "#5AAEE8"], 0, 0, 0, 1)}"`)}<g clip-path="${d.clip(rr(x + 9, y + h + 9, 32, 41, 4))}">${person(x + 25, y + h + 28, 1.08, { jacket: "#1E2A4A" })}</g>
${bars(x + 50, y + h + 11, [[0, 40, DARK], [0, 54, "#8FB9D6"], [0, 34, DARK], [0, 48, "#8FB9D6"]], { gap: 10.4, h: 4.6 })}
${[58, 66].map((dy) => stroke(`M${x + 10} ${y + h + dy}H${x + w - 10}`, "#48688A", 3.4, 'stroke-dasharray="1 5.6"')).join("")}
${corners(x - 9, y + h - 6, w + 18, h + 15, 20, HUE.sky[1], 5)}${badge(d, 268, 150, 21, "sky", text("1:1", 0, 5.6, 15))}`;
  }],
  text: ["tall", (d) => `<g transform="rotate(-7 120 110)">${rr(52, 30, 122, 164, 8, `fill="${d.lin(["#E9DFCC", "#CDBFA6"])}" filter="${d.shadow("#3B2F1C", 4, 5, 0.3)}"`)}${bars(68, 52, [90, 74, 90, 60, 86, 90, 48], { gap: 18, h: 6, color: "#8E8065" })}</g>${paper(d, 172, 44, 142, 158, { r: 9 })}${rr(186, 60, 70, 9, 4.5, `fill="${DARK}"`)}${bars(186, 84, [112, 96, 112], { gap: 15, h: 6, color: LINE })}${rr(184, 124, 116, 17, 4, `fill="${HUE.violet[0]}" opacity=".42"`)}${rr(184, 142, 82, 17, 4, `fill="${HUE.violet[0]}" opacity=".42"`)}${bars(186, 129, [112, 76], { gap: 18, h: 6.4, color: HUE.violet[2] })}<circle cx="184" cy="121" r="5" fill="${HUE.violet[1]}"/>${stroke("M184 121V141", HUE.violet[1], 2.6)}<circle cx="266" cy="162" r="5" fill="${HUE.violet[1]}"/>${stroke("M266 142V162", HUE.violet[1], 2.6)}${bars(186, 171, [112, 64], { gap: 15, h: 6, color: LINE })}`],
  sign: ["tall", (d) => `${sheet(d, 92, 12, 176, 220, { rows: 7, head: 0.46, gap: 14, lh: 5 })}${stroke("M116 178H236", "#CBD5EA", 2.4)}${stroke("M122 166C132 142 142 132 145 141S132 170 144 166S160 142 166 146S162 166 172 164S184 144 190 150S190 166 202 160S216 152 230 158", d.lin([HUE.cobalt[1], HUE.cobalt[2]], 0, 0, 1, 0), 5.4)}${seal(232, 128, 24)}${pen(d, 226, 160, 104, -46, "ink", 15)}`],
  watermark: ["tall", (d) => `${sheet(d, 98, 12, 164, 216, { rows: 11, head: 0.5, gap: 15, lh: 5 })}<g clip-path="${d.clip(rr(98, 12, 164, 216, 5))}"><g transform="rotate(-30 180 120)" font-family="Inter, 'PingFang TC', sans-serif">${[0, 1, 2, 3, 4, 5].map((j) => [0, 1, 2].map((i) => `<text x="${52 + i * 104 + (j % 2) * 50}" y="${8 + j * 46}" font-size="19" font-weight="800" fill="${HUE.sky[1]}" opacity=".62" letter-spacing="1">COPY</text>`).join("")).join("")}</g></g>${badge(d, 262, 58, 22, "sky", stroke("M0 -11C5 -4 8 0 8 4.4A8 8 0 0 1 -8 4.4C-8 0 -5 -4 0 -11Z", "#fff", 3.4))}`],
  translate: ["tall", (d) => `<g transform="rotate(-4 120 110)">${paper(d, 58, 24, 120, 164, { r: 8 })}${text("Menu", 118, 54, 22, DARK, { weight: 800 })}${bars(74, 72, [[0, 56, LINE], [0, 44, LINE], [0, 60, LINE], [0, 40, LINE], [0, 52, LINE]], { gap: 20, h: 6 })}${bars(74, 72, [[72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]]], { gap: 20, h: 6 })}</g><g transform="rotate(4 240 120)">${paper(d, 182, 34, 120, 164, { r: 8 })}${text("菜單", 242, 65, 22, HUE.sky[2], { weight: 800 })}${bars(198, 82, [[0, 44, "#8FC3EC"], [0, 54, "#8FC3EC"], [0, 40, "#8FC3EC"], [0, 58, "#8FC3EC"], [0, 46, "#8FC3EC"]], { gap: 20, h: 6 })}${bars(198, 82, [[72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]], [72, 16, HUE.amber[1]]], { gap: 20, h: 6 })}</g>${badge(d, 180, 112, 21, "sky", stroke("M-9 -4H8M3 -9L8 -4L3 1M9 5H-8M-3 0L-8 5L-3 10", "#fff", 3.4))}`],
  solve: ["tall", (d) => `${paper(d, 66, 18, 144, 206, { r: 8 })}${text("∠ABC = ?", 138, 48, 19, DARK, { weight: 800 })}${stroke("M92 142L128 66L186 142Z", HUE.cobalt[1], 4)}${stroke("M128 66V142", HUE.coral[1], 3, 'stroke-dasharray="5 6"')}${text("A", 128, 60, 0, DARK)}${bars(84, 160, [108, 84, 96], { gap: 14, h: 5.4 })}<g filter="${d.shadow(HUE.violet[2], 5, 7, 0.34)}">${rr(178, 76, 134, 112, 14, 'fill="#fff"')}</g>${badge(d, 200, 98, 12, "violet", spark(0, 0, 8.5))}${rr(219, 93, 64, 9, 4.5, `fill="${HUE.violet[1]}"`)}${[0, 1, 2].map((i) => `<circle cx="198" cy="${124 + i * 18}" r="5.4" fill="${HUE.violet[0]}"/>${rr(210, 121 + i * 18, [84, 70, 52][i], 6.4, 3.2, `fill="${LINE}"`)}`).join("")}${badge(d, 304, 178, 17, "emerald", check(1.7, "#fff", 5))}`],

  // Wide --------------------------------------------------------------------------------------
  id_photo: ["wide", (d) => `<g filter="${d.shadow(HUE.cobalt[2], 4, 5, 0.32)}">${rr(66, 12, 88, 116, 8, `fill="${d.lin(["#73A6FF", "#2F62F0"], 0, 0, 0, 1)}"`)}</g><g clip-path="${d.clip(rr(66, 12, 88, 116, 8))}">${person(110, 62, 2.42, { jacket: "#1E2A4A" })}</g>${rr(66, 12, 88, 116, 8, 'fill="none" stroke="#fff" stroke-width="5"')}${[HUE.coral[1], "#FFFFFF", HUE.cobalt[1]].map((c, i) => `<circle cx="166" cy="${92 + i * 0}" r="0"/>${`<circle cx="${148 + i * 14}" cy="126" r="10.5" fill="${c}" stroke="#fff" stroke-width="3.4" filter="${d.shadow("#1F2B4D", 1.5, 1.6, 0.25)}"/>`}`).join("")}`],
  book: ["wide", (d) => `<g filter="${d.shadow(HUE.amber[2], 4, 5, 0.32)}"><path d="M102 40C82 24 54 21 26 25V118C54 114 82 118 102 132C122 118 150 114 178 118V25C150 21 122 24 102 40Z" fill="#fff"/></g><path d="M102 40C122 24 150 21 178 25V118C150 114 122 118 102 132Z" fill="${d.lin([[0, "#D9C9A4"], [0.2, "#FFF9EB"], [1, "#FFFFFF"]], 0, 0, 1, 0)}"/><path d="M102 40C82 24 54 21 26 25V118C54 114 82 118 102 132Z" fill="${d.lin([[0, "#FFFFFF"], [0.8, "#FFF9EB"], [1, "#D9C9A4"]], 0, 0, 1, 0)}"/>${stroke("M40 44C56 42 74 46 88 54M40 60C56 58 74 62 88 70M40 76C56 74 74 78 88 86M40 92C50 91 62 93 72 96M164 44C148 42 130 46 116 54M164 60C148 58 130 62 116 70M164 76C148 74 130 78 116 86", "#D3B36A", 4.6)}${corners(16, 12, 172, 128, 24, HUE.amber[1], 5.6)}`],
  no_handwriting: ["wide", (d) => `${paper(d, 48, 12, 104, 134, { r: 7 })}<g clip-path="${d.clip(rr(48, 12, 104, 134, 7))}">${bars(60, 28, [70, 54], { gap: 15, h: 6 })}${text("3 + 4 =", 88, 80, 19, DARK, { weight: 700 })}${text("6 × 7 =", 88, 112, 19, DARK, { weight: 700 })}</g>${text("7", 132, 80, 26, HUE.coral[1], { weight: 700, family: "'Bradley Hand','Comic Sans MS',cursive", extra: 'opacity=".95"' })}<g opacity=".28">${text("42", 134, 113, 26, HUE.coral[1], { weight: 700, family: "'Bradley Hand','Comic Sans MS',cursive" })}</g><g transform="rotate(-38 142 118)" filter="${d.shadow(HUE.pink[2], 3, 3.4, 0.32)}">${rr(112, 102, 66, 31, 9, 'fill="#fff"')}<path d="M138 102H169A9 9 0 0 1 178 111V124A9 9 0 0 1 169 133H138Z" fill="${d.gel("pink")}"/></g>${spark(116, 132, 7, HUE.pink[1])}`],
  receipt: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3, 4, 0.3)}"><path d="M66 12H140V136l-9.2 -7l-9.2 7l-9.3 -7l-9.3 7l-9.2 -7l-9.3 7l-9.2 -7l-9.3 7Z" fill="#fff"/></g>${rr(84, 24, 38, 8, 4, `fill="${DARK}"`)}${[0, 1, 2].map((i) => bars(76, 44 + i * 14, [[0, 28, LINE], [0, 0]], { h: 5 }) + rr(114, 44 + i * 14, 16, 5, 2.5, `fill="${LINE}"`)).join("")}${stroke("M76 90H130", LINE, 2, 'stroke-dasharray="4 4"')}${text("$ 128", 103, 113, 19, HUE.sky[2], { weight: 800 })}`],
  images: ["wide", (d) => `<g transform="rotate(10 130 70)"><g filter="${d.shadow("#22356B", 3, 4, 0.3)}">${rr(84, 14, 80, 96, 9, 'fill="#fff"')}</g>${mountains(d, 90, 20, 68, 84, ["violet", "pink"])}</g><g transform="rotate(-8 84 88)"><g filter="${d.shadow("#22356B", 3, 4, 0.32)}">${rr(40, 34, 84, 100, 9, 'fill="#fff"')}</g>${mountains(d, 46, 40, 72, 88)}</g>`],
  long_image: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3, 4, 0.32)}">${rr(66, -10, 74, 176, 9, 'fill="#fff"')}</g>${mountains(d, 73, 6, 60, 42)}${bars(75, 57, [56, 40], { gap: 11, h: 5 })}${mountains(d, 73, 80, 60, 42, ["amber", "coral"])}${bars(75, 132, [56, 40], { gap: 11, h: 5 })}${stroke("M158 24V124M150 33L158 24L166 33M150 115L158 124L166 115", HUE.sky[1], 5.4)}`],
  import_images: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.32)}">${rr(40, 22, 112, 100, 11, 'fill="#fff"')}</g>${mountains(d, 48, 30, 96, 84)}${badge(d, 150, 116, 21, "cobalt", stroke("M0 -8.6V8.6M-8.6 0H8.6", "#fff", 5.4))}`],
  import_files: ["wide", (d) => `<g transform="rotate(-10 70 80)">${doc(d, 38, 30, 56, 74, "cobalt", { r: 8, fold: 17 })}${text("W", 65, 83, 30)}</g><g transform="rotate(9 132 76)">${doc(d, 106, 26, 56, 74, "emerald", { r: 8, fold: 17 })}${text("X", 133, 80, 30)}</g>${doc(d, 70, 44, 62, 84, "coral", { r: 9, fold: 19 })}${text("PDF", 101, 105, 22)}`],
  erase: ["wide", (d) => `${paper(d, 40, 14, 116, 128, { r: 7 })}${bars(54, 32, [88, 70, 88], { gap: 16, h: 6 })}<g clip-path="${d.clip(rr(40, 14, 116, 128, 7))}"><circle cx="84" cy="104" r="26" fill="none" stroke="#B98A5B" stroke-width="8" opacity=".5"/>${rr(78, 74, 80, 70, 0, 'fill="#F0F4FD"')}</g><g transform="rotate(-42 130 100)" filter="${d.shadow(HUE.pink[2], 3.5, 4, 0.34)}">${rr(88, 80, 82, 38, 11, `fill="${d.lin(["#FFFFFF", "#DCE4F4"], 0, 0, 0, 1)}"`)}<path d="M120 80H159A11 11 0 0 1 170 91V107A11 11 0 0 1 159 118H120Z" fill="${d.lin(HUE.pink, 0, 0, 0, 1)}"/>${rr(126, 85, 38, 5, 2.5, 'fill="#fff" opacity=".45"')}</g>${spark(88, 122, 10, HUE.pink[1])}${spark(70, 134, 5.5, HUE.pink[0])}`],
  edit_text: ["wide", (d) => `${paper(d, 36, 18, 128, 118, { r: 7 })}${bars(50, 34, [100, 76], { gap: 16, h: 6 })}${rr(47, 66, 106, 32, 6, `fill="#EEF3FF" stroke="${HUE.cobalt[1]}" stroke-width="2.6"`)}${text("2026", 82, 89.4, 23, HUE.cobalt[2], { weight: 800 })}${stroke("M115 72V92", HUE.amber[1], 4)}${[[47, 66], [153, 66], [47, 98], [153, 98]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.6" fill="#fff" stroke="${HUE.cobalt[1]}" stroke-width="2.6"/>`).join("")}${bars(50, 112, [100], { h: 6 })}`],
  formula: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3, 4, 0.26)}">${rr(26, 18, 148, 52, 10, `fill="${d.lin(["#4B5A7C", "#25304F"])}"`)}</g>${text("∫ x² dx", 100, 53, 29, "#fff", { weight: 500, family: "'Bradley Hand','Comic Sans MS',cursive" })}<g filter="${d.shadow(HUE.violet[2], 3, 4, 0.3)}">${rr(36, 80, 138, 54, 10, 'fill="#fff"')}</g><g font-family="'Times New Roman',Georgia,serif" fill="${HUE.violet[2]}" text-anchor="middle"><text x="83" y="104" font-size="24" font-style="italic">x</text><text x="94.5" y="95" font-size="14">3</text><text x="86" y="128" font-size="21">3</text><text x="131" y="115" font-size="26">+ <tspan font-style="italic">C</tspan></text></g>${stroke("M70 109H103", HUE.violet[2], 2.4)}`],
  invoice: ["wide", (d) => `${paper(d, 22, 26, 150, 98, { r: 7 })}${rr(60, 36, 74, 8, 4, `fill="${HUE.coral[1]}"`)}${stroke("M66 50H128", HUE.coral[0], 2)}<ellipse cx="97" cy="42" rx="24" ry="14" fill="none" stroke="${HUE.coral[1]}" stroke-width="2.6" opacity=".55"/>${qr(30, 33, 2.5, "#27324A")}${table(d, 32, 62, 130, 4, 4, { rh: 12.6, head: "coral" })}`],
  statement: ["wide", (d) => `${paper(d, 40, 10, 118, 134, { r: 7 })}${rr(52, 22, 46, 8, 4, `fill="${DARK}"`)}${table(d, 50, 40, 98, 7, 3, { rh: 13, head: "emerald", accent: 1 })}${badge(d, 156, 120, 20, "emerald", stroke("M-9 5L-3 -2L2 2.4L9 -6M3.6 -6.4H9V-1", "#fff", 3.8))}`],
  grade: ["wide", (d) => `${paper(d, 42, 10, 112, 134, { r: 7 })}${["7 + 8 = 15", "9 × 6 = 54", "12 − 5 = 8"].map((s, i) => text(s, 92, 40 + i * 30, 16.5, DARK, { weight: 600 })).join("")}${at(144, 34, 0, check(2, HUE.emerald[1], 6))}${at(144, 64, 0, check(2, HUE.emerald[1], 6))}<ellipse cx="92" cy="94" rx="49" ry="14" fill="none" stroke="${HUE.coral[1]}" stroke-width="4" transform="rotate(-3 92 94)"/>${text("7", 150, 104, 24, HUE.coral[1], { weight: 700, family: "'Bradley Hand','Comic Sans MS',cursive" })}${bars(58, 122, [62], { h: 6 })}`],
  mistakes: ["wide", (d) => `<g transform="rotate(5 110 80)">${paper(d, 56, 14, 100, 124, { r: 7 })}</g><g filter="${d.shadow(HUE.amber[2], 3.5, 4.5, 0.3)}">${rr(42, 14, 102, 126, 9, `fill="${d.gel("amber")}"`)}</g>${rr(42, 14, 17, 126, 8, 'fill="#fff" opacity=".28"')}${rr(72, 34, 58, 34, 6, 'fill="#fff"')}${stroke("M84 44L92 52L108 58M0 0", "none", 0)}${at(89, 51, 0, stroke("M-6 -6L6 6M6 -6L-6 6", HUE.coral[1], 5))}${at(112, 51, 0, check(1.5, HUE.emerald[1], 5))}${bars(72, 82, [56, 42], { gap: 13, h: 6, color: "#fff", op: 0.9 })}`],
  resume: ["wide", (d) => `${paper(d, 50, 8, 104, 142, { r: 7 })}<path d="M50 15A7 7 0 0 1 57 8H86V150H57A7 7 0 0 1 50 143Z" fill="${d.gel("cobalt")}"/><circle cx="68" cy="32" r="0"/><g clip-path="${d.clip('<circle cx="86" cy="42" r="20"/>')}"><circle cx="86" cy="42" r="20" fill="#DCE6FF"/>${person(86, 41, 1.22, { jacket: "#1E2A4A" })}</g><circle cx="86" cy="42" r="20" fill="none" stroke="#fff" stroke-width="4"/>${rr(112, 30, 34, 7, 3.5, `fill="${DARK}"`)}${rr(112, 43, 24, 5, 2.5, `fill="${LINE}"`)}${bars(58, 76, [20, 16, 20, 14], { gap: 13, h: 5, color: "#fff", op: 0.75 })}${bars(95, 76, [50, 42, 50, 34, 48], { gap: 13, h: 5 })}`],
  count: ["wide", (d) => `${[[62, 44], [98, 44], [134, 44], [44, 76], [80, 76], [116, 76], [152, 76], [62, 108], [98, 108], [134, 108]].map(([x, y], i) => `<g filter="${d.shadow("#22356B", 2, 2.4, 0.28)}"><circle cx="${x}" cy="${y}" r="16.4" fill="${d.lin(["#E3E9F4", "#9AA9C4"])}"/></g><circle cx="${x}" cy="${y}" r="10.6" fill="${d.lin(["#6B7A98", "#36435F"])}"/>${i < 7 ? `<circle cx="${x}" cy="${y}" r="9" fill="${HUE.cobalt[1]}"/>${text(String(i + 1), x, y + 4.6, 12.5)}` : ""}`).join("")}`],
  qr: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.3)}">${rr(48, 22, 102, 102, 14, 'fill="#fff"')}</g>${qr(60, 34, 8.7, "#1E2A4A")}<g filter="${d.shadow("#1F2B4D", 1, 1.4, 0.3)}">${rr(88, 62, 22, 22, 6, `fill="${d.gel("cobalt")}" stroke="#fff" stroke-width="3"`)}</g>${corners(36, 10, 126, 126, 24, HUE.cobalt[1], 6)}`],
  stamp_camera: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.32)}">${rr(26, 16, 144, 112, 10, 'fill="#fff"')}</g>${mountains(d, 32, 22, 132, 100, ["sky", "teal"])}<g clip-path="${d.clip(rr(32, 22, 132, 100, 6))}">${rr(32, 74, 132, 50, 0, `fill="${d.lin([[0, "#0B1730", 0], [1, "#0B1730", 0.72]], 0, 0, 0, 1)}"`)}</g>${text("08:30", 66, 104, 20, "#fff", { weight: 800 })}${rr(40, 110, 62, 5, 2.5, 'fill="#fff" opacity=".85"')}${rr(37, 86, 3.4, 30, 1.7, `fill="${HUE.amber[1]}"`)}`],
  evidence: ["wide", (d) => `${paper(d, 40, 10, 104, 136, { r: 7 })}${mountains(d, 50, 20, 84, 50, ["ink", "ink"], 5)}${bars(50, 80, [84, 60], { gap: 11, h: 5 })}${text("9f2c…a71e", 82, 116, 13, HUE.emerald[2], { weight: 700, family: "Menlo, monospace" })}<g filter="${d.shadow(HUE.emerald[2], 3, 4, 0.36)}"><path d="M140 70L170 81V103C170 122 157 133 140 140C123 133 110 122 110 103V81Z" fill="${d.gel("emerald")}"/></g>${at(140, 106, 0, check(2.4, "#fff", 7))}`],
  greeting: ["wide", (d) => `<g transform="rotate(-5 100 76)"><g filter="${d.shadow(HUE.coral[2], 4, 5, 0.32)}">${rr(46, 10, 100, 130, 9, `fill="${d.lin(["#FF6F5B", "#C9271A"], 0, 0, 0.4, 1)}"`)}</g>${rr(53, 17, 86, 116, 6, `fill="none" stroke="#FFD98A" stroke-width="2.2"`)}<circle cx="96" cy="62" r="27" fill="#FFE3A1"/>${text("福", 96, 74, 33, "#C9271A", { weight: 700, family: "'Kaiti TC','STKaiti','Songti TC',serif" })}${rr(76, 102, 40, 6, 3, 'fill="#FFE3A1"')}${rr(84, 114, 24, 5, 2.5, 'fill="#FFE3A1" opacity=".7"')}</g>${spark(158, 34, 10, HUE.amber[1])}${spark(36, 112, 7, HUE.amber[1])}`],
  photo_hd: ["wide", (d) => `<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.32)}">${rr(28, 18, 144, 112, 10, 'fill="#fff"')}</g><g clip-path="${d.clip(rr(35, 25, 65, 98, 5))}"><g opacity=".85">${rr(35, 25, 130, 98, 0, 'fill="#CDBB99"')}${person(100, 72, 2.15, { skin: "#C7AF8C", hair: "#6A5A42", jacket: "#8B7858", shirt: "#8B7858" })}</g>${stroke("M46 36L60 58M78 98L92 116M50 92L58 84", "#EFE5CD", 2)}</g><g clip-path="${d.clip(rr(100, 25, 65, 98, 5))}">${rr(35, 25, 130, 98, 0, `fill="${d.lin(["#8FD3FF", "#DDF1FF"], 0, 0, 0, 1)}"`)}${person(100, 72, 2.15, { jacket: "#2E5BFF" })}</g>${stroke("M100 18V130", "#fff", 4)}<g filter="${d.shadow("#1F2B4D", 1.4, 2, 0.3)}"><circle cx="100" cy="74" r="12" fill="#fff"/></g>${stroke("M96.6 69.4L92 74L96.6 78.6M103.4 69.4L108 74L103.4 78.6", HUE.amber[2], 2.6)}`],
  compare: ["wide", (d) => `<g transform="rotate(-4 58 74)">${paper(d, 12, 16, 84, 116, { r: 7 })}${bars(23, 30, [60, 46], { gap: 13, h: 5.4 })}${rr(18, 60, 72, 26, 7, `fill="${HUE.coral[1]}" opacity=".16"`)}${text("28,000", 54, 79.4, 19, HUE.coral[2], { weight: 800 })}${bars(23, 98, [60, 34], { gap: 13, h: 5.4 })}</g><g transform="rotate(4 134 74)">${paper(d, 94, 12, 84, 122, { r: 7 })}${bars(105, 27, [60, 46], { gap: 13, h: 5.4 })}${rr(100, 58, 72, 26, 7, `fill="${HUE.emerald[1]}" opacity=".18"`)}${text("82,000", 136, 77.4, 19, HUE.emerald[2], { weight: 800 })}${bars(105, 97, [60, 40], { gap: 13, h: 5.4 })}</g>${badge(d, 96, 122, 17, "violet", stroke("M-6.4 -3.2H6.4M-6.4 3.2H6.4M4.4 -7.4L-4.4 7.4", "#fff", 3))}`],
  tamper: ["wide", (d) => `${paper(d, 34, 14, 116, 124, { r: 7 })}${bars(48, 30, [88, 64], { gap: 15, h: 6 })}${text("1", 56, 90, 25, DARK, { weight: 800 })}${bars(48, 108, [88, 50], { gap: 14, h: 6 })}${lens(d, 90, 80, 25, "coral", 0.9)}${text("8", 90, 92, 34, HUE.coral[1], { weight: 800 })}${text("00", 131, 90, 25, DARK, { weight: 800 })}`],
  collage: ["wide", (d) => `${paper(d, 46, 8, 104, 140, { r: 7 })}${[[56, 18], [101, 18], [56, 64], [101, 64], [56, 110], [101, 110]].map(([x, y], i) => `<g clip-path="${d.clip(rr(x, y, 39, 40, 4))}">${i % 3 === 0 ? mountains(d, x, y, 39, 40, ["sky", "emerald"], 4) : i % 3 === 1 ? `${rr(x, y, 39, 40, 4, 'fill="#E6EDFB"')}${bars(x + 6, y + 8, [27, 20, 27, 14], { gap: 7.4, h: 3.4 })}` : mountains(d, x, y, 39, 40, ["amber", "coral"], 4)}</g>`).join("")}`],
  /** Everything one application needs, in one folder. */
  packet: ["wide", (d) => {
    const photo = `<g filter="${d.shadow("#22356B", 2, 2.6, 0.3)}">${rr(118, 26, 36, 46, 4, 'fill="#fff"')}</g><g clip-path="${d.clip(rr(121.5, 29.5, 29, 36, 2))}">${rr(121.5, 29.5, 29, 36, 0, `fill="${d.gel("sky")}"`)}${person(136, 46, 0.92, { jacket: "#1E2A4A" })}</g>`;
    const passport = `<g transform="rotate(5 92 50)"><g filter="${d.shadow(HUE.cobalt[2], 2, 2.6, 0.34)}">${rr(70, 14, 50, 70, 5, `fill="${d.gel("cobalt")}"`)}</g><circle cx="95" cy="40" r="11" fill="none" stroke="#FFE3A1" stroke-width="2.6"/>${stroke("M84 40H106M95 29C88 35 88 45 95 51M95 29C102 35 102 45 95 51", "#FFE3A1", 1.8)}${rr(82, 58, 26, 4, 2, 'fill="#FFE3A1"')}</g>`;
    return `<g filter="${d.shadow(HUE.teal[2], 3.5, 4.5, 0.3)}"><path d="M26 44a8 8 0 0 1 8-8h32l10 11h80a8 8 0 0 1 8 8v80H26Z" fill="${d.lin([HUE.teal[1], HUE.teal[2]])}"/></g><g transform="rotate(-7 58 60)">${sheet(d, 36, 20, 52, 76, { rows: 5, head: 0.6, gap: 10, lh: 4, r: 4 })}</g>${photo}${passport}
<g filter="${d.shadow(HUE.teal[2], 2, 3, 0.36)}"><path d="M20 76a7 7 0 0 1 7-7h136a7 7 0 0 1 7 7l-5 59a8 8 0 0 1-8 7H33a8 8 0 0 1-8-7Z" fill="${d.lin([HUE.teal[0], HUE.teal[1]], 0, 0, 0.5, 1)}"/></g>${[92, 116].map((y, i) => `<circle cx="46" cy="${y}" r="8" fill="#fff"/>${at(46, y, 0, check(0.86, HUE.teal[1], 3))}${rr(62, y - 3, [70, 50][i], 6, 3, 'fill="#fff" opacity=".9"')}`).join("")}`;
  }],
  /** The same page in another language: everything stays in its place. */
  same_layout: ["wide", (d) => {
    const pageOf = (x, y, word, hue, line) => `${paper(d, x, y, 84, 112, { r: 6 })}${text(word, x + 20, y + 24, 17, HUE[hue][2], { weight: 800 })}${rr(x + 34, y + 13, 38, 6, 3, `fill="${line}"`)}${mountains(d, x + 11, y + 34, 28, 26, ["sky", hue === "ink" ? "ink" : "teal"], 3)}${bars(x + 45, y + 36, [28, 22, 28], { gap: 9, h: 4.4, color: line })}${bars(x + 11, y + 70, [62, 54, 62, 36], { gap: 9.4, h: 4.4, color: line })}`;
    return `<g transform="rotate(-4 62 76)">${pageOf(16, 16, "A", "ink", LINE)}</g><g transform="rotate(3 134 80)">${pageOf(92, 22, "文", "teal", "#8FD9D1")}</g>${badge(d, 95, 82, 16, "teal", stroke("M-6 -3H6L2 -7M6 4H-6L-2 8", "#fff", 3))}`;
  }],

  /** Several files become one. */
  merge: ["wide", (d) => `<g transform="rotate(-12 50 74)">${sheet(d, 16, 22, 68, 90, { rows: 5, head: 0.6, gap: 12, lh: 4.6, headColor: HUE.coral[1] })}</g><g transform="rotate(11 146 70)">${sheet(d, 110, 18, 68, 90, { rows: 5, head: 0.6, gap: 12, lh: 4.6, headColor: HUE.sky[1] })}</g>${doc(d, 60, 34, 74, 100, "violet", { r: 10, fold: 21 })}${text("PDF", 97, 100, 25)}${badge(d, 134, 124, 19, "emerald", stroke("M0 -7.6V7.6M-7.6 0H7.6", "#fff", 5))}`],
  /** The same page in far fewer bytes. */
  compress: ["wide", (d) => `${sheet(d, 16, 10, 92, 124, { rows: 2, head: 0.55, gap: 13, lh: 5 })}${mountains(d, 27, 62, 70, 35, ["sky", "emerald"], 4)}<g filter="${d.shadow(HUE.amber[2], 1.6, 2, 0.3)}">${rr(29, 104, 66, 23, 11.5, `fill="${d.gel("amber")}"`)}</g>${text("8 MB", 62, 120.6, 14.5)}${doc(d, 128, 42, 46, 60, "emerald", { r: 7, fold: 14 })}${text("PDF", 151, 82, 15.5)}<g filter="${d.shadow(HUE.emerald[2], 1.6, 2, 0.3)}">${rr(115, 104, 72, 23, 11.5, `fill="${d.gel("emerald")}"`)}</g>${text("200 KB", 151, 120.6, 14.5)}${badge(d, 116, 62, 15, "emerald", stroke("M-6 0H5.6M0.8 -5L6 0L0.8 5", "#fff", 3.6))}`],
  /** One file, cut where you say. */
  split: ["wide", (d) => `<g transform="rotate(-5 58 74)">${sheet(d, 20, 18, 76, 104, { rows: 6, head: 0.6, gap: 13, lh: 4.8, headColor: HUE.amber[1] })}</g><g transform="rotate(5 138 78)">${sheet(d, 100, 22, 76, 104, { rows: 6, head: 0.6, gap: 13, lh: 4.8, headColor: HUE.cobalt[1] })}</g>${stroke("M98 6V146", HUE.amber[1], 3.4, 'stroke-dasharray="7 7"')}${badge(d, 98, 78, 21, "amber", `<g transform="rotate(-90)">${stroke("M-9.4 -5.6L9.4 4.8M-9.4 5.6L9.4 -4.8", "#fff", 3)}<circle cx="-11.4" cy="-7" r="3.6" fill="none" stroke="#fff" stroke-width="2.8"/><circle cx="-11.4" cy="7" r="3.6" fill="none" stroke="#fff" stroke-width="2.8"/></g>`)}`],
  /** Opens with the password only. */
  encrypt: ["wide", (d) => `${sheet(d, 34, 10, 98, 128, { rows: 4, head: 0.55, gap: 14, lh: 5.2 })}${rr(46, 92, 74, 26, 7, `fill="#EAF0FF" stroke="${HUE.cobalt[0]}" stroke-width="2"`)}${[58, 72, 86, 100].map((x) => `<circle cx="${x + 4}" cy="105" r="4" fill="${DARK}"/>`).join("")}<g filter="${d.shadow(HUE.amber[2], 3.4, 4.4, 0.36)}"><path d="M130 74V62a19 19 0 0 1 38 0V74" fill="none" stroke="#8793AB" stroke-width="9"/>${rr(118, 72, 62, 52, 12, `fill="${d.gel("amber")}"`)}</g><circle cx="149" cy="94" r="6.6" fill="#fff"/>${rr(146, 95, 6, 15, 3, 'fill="#fff"')}`],
  /** Pages in the order you want them. */
  pages: ["wide", (d) => `${[[24, 14, 1], [80, 14, 2], [24, 84, 4]].map(([x, y, n]) => `${sheet(d, x, y, 46, 60, { rows: 4, head: 0.6, gap: 9.4, lh: 3.6, r: 4 })}<circle cx="${x + 38}" cy="${y + 51}" r="8.6" fill="${HUE.cobalt[0]}"/>${text(n, x + 38, y + 55.2, 11.6)}`).join("")}${rr(80, 84, 46, 60, 5, `fill="${HUE.cobalt[1]}" fill-opacity=".12" stroke="${HUE.cobalt[1]}" stroke-width="2" stroke-dasharray="5 5"`)}<g transform="rotate(9 140 78)">${sheet(d, 112, 44, 56, 74, { rows: 4, head: 0.6, gap: 11.4, lh: 4.4, r: 5, headColor: HUE.cobalt[1] })}</g>${badge(d, 164, 116, 12, "cobalt", text(3, 0, 5.2, 15))}${stroke("M158 26C174 30 178 42 172 54M178.6 46L171 56.4L162.4 48", HUE.cobalt[1], 4.4)}`],
  /** A form, filled in on the screen. */
  fill_form: ["wide", (d) => `${paper(d, 34, 8, 122, 136, { r: 7 })}${rr(47, 20, 58, 8.4, 4.2, `fill="${DARK}"`)}${[42, 68, 94].map((y, i) => `${rr(47, y, 96, 19, 5, `fill="${i === 1 ? "#E6FAF7" : "#F1F5FE"}" stroke="${i === 1 ? HUE.teal[1] : "#CBD7F0"}" stroke-width="${i === 1 ? 2.6 : 1.6}"`)}`).join("")}${rr(54, 48.6, 52, 6, 3, `fill="${DARK}"`)}${rr(54, 74.6, 38, 6, 3, `fill="${HUE.teal[2]}"`)}${stroke("M97 71.6V84", HUE.teal[1], 2.8)}${rr(54, 100.6, 30, 6, 3, `fill="${LINE}"`)}${rr(47, 121, 14, 14, 4, `fill="${HUE.teal[1]}"`)}${at(54, 128, 0, check(0.86, "#fff", 2.8))}${rr(67, 125, 50, 6, 3, `fill="${LINE}"`)}${pen(d, 118, 82, 74, -40, "teal", 12)}`],
  /** Words gone for good, not just covered. */
  redact: ["wide", (d) => `${paper(d, 24, 8, 118, 136, { r: 7 })}${rr(36, 20, 56, 8.4, 4.2, `fill="${DARK}"`)}${[40, 56, 72, 88, 104, 120].map((y, i) => bars(36, y, [[92, 80, 94, 70, 92, 56][i]], { h: 6 })).join("")}${[[66, 51.5, 62], [36, 67.5, 44], [58, 99.5, 70]].map(([x, y, w]) => rr(x, y, w, 15, 3.4, 'fill="#1B2438"')).join("")}<g transform="translate(129 107) rotate(-42)" filter="${d.shadow("#1F2B4D", 2.4, 3, 0.32)}"><path d="M0 0L9 -8V8Z" fill="#1B2438"/>${rr(8, -10, 13, 20, 3, 'fill="#3B4658"')}${rr(20, -11.5, 42, 23, 7, `fill="${d.lin(["#B7C0CE", "#667085", "#3B4658"], 0, 0, 0, 1)}"`)}${rr(24, -7.4, 32, 4.4, 2.2, 'fill="#fff" opacity=".34"')}</g>`],
  /** Photos, each a page of one file. */
  to_pdf: ["wide", (d) => `<g transform="rotate(-9 58 76)"><g filter="${d.shadow("#22356B", 3, 4, 0.3)}">${rr(12, 38, 84, 68, 8, 'fill="#fff"')}</g>${mountains(d, 18, 44, 72, 56, ["violet", "pink"], 5)}</g><g transform="rotate(5 66 74)"><g filter="${d.shadow("#22356B", 3, 4, 0.32)}">${rr(24, 44, 84, 68, 8, 'fill="#fff"')}</g>${mountains(d, 30, 50, 72, 56, ["sky", "emerald"], 5)}</g>${doc(d, 110, 26, 68, 92, "coral", { r: 10, fold: 20 })}${text("PDF", 145, 82, 23)}${badge(d, 107, 104, 17, "cobalt", stroke("M-6.6 0H6.2M1 -5.6L6.8 0L1 5.6", "#fff", 4))}`],
  /** A tinted carbon slip comes out as a clean form, its seal still red. */
  carbon: ["wide", (d) => `<g transform="rotate(-8 62 76)">${paper(d, 18, 14, 88, 122, { r: 6, fill: d.lin(["#FFDCE6", "#F6B6CB"], 0, 0, 0.6, 1), shade: HUE.pink[2] })}${rr(30, 26, 42, 7, 3.5, 'fill="#B0708F"')}${bars(30, 44, [62, 50, 62, 38, 56], { gap: 14, h: 5, color: "#CE8FAC" })}</g>${paper(d, 78, 12, 96, 130, { r: 7 })}${rr(90, 24, 48, 8, 4, `fill="${DARK}"`)}${table(d, 88, 42, 76, 4, 3, { rh: 13, head: "teal" })}${bars(90, 106, [40, 30], { gap: 12, h: 5 })}${seal(148, 114, 17)}${badge(d, 80, 104, 16, "teal", spark(0, 0, 11))}`],

  // Third --------------------------------------------------------------------------------------
  word: ["third", (d) => `${sheet(d, 48, 14, 108, 150, { rows: 5, head: 0.7, gap: 13, lh: 5 })}${mountains(d, 61, 108, 40, 32, ["sky", "cobalt"], 4)}${bars(108, 110, [34, 26], { gap: 12, h: 5 })}<g filter="${d.shadow(HUE.cobalt[2], 3, 4, 0.36)}">${rr(116, 78, 58, 58, 13, `fill="${d.gel("cobalt")}"`)}</g>${text("W", 145, 120, 35)}`],
  excel: ["third", (d) => `${paper(d, 40, 14, 116, 150, { r: 7 })}${rr(52, 26, 50, 8, 4, `fill="${DARK}"`)}${table(d, 50, 44, 96, 7, 4, { rh: 14 })}<g filter="${d.shadow(HUE.emerald[2], 3, 4, 0.36)}">${rr(116, 78, 58, 58, 13, `fill="${d.gel("emerald")}"`)}</g>${text("X", 145, 120, 35)}`],
  ppt: ["third", (d) => `<g filter="${d.shadow("#22356B", 3, 4, 0.3)}">${rr(30, 28, 134, 92, 8, 'fill="#fff"')}</g>${rr(42, 40, 60, 9, 4.5, `fill="${HUE.coral[1]}"`)}${bars(42, 58, [44, 36], { gap: 11, h: 5 })}<g fill="${HUE.coral[0]}">${rr(100, 82, 10, 24, 2)}${rr(115, 68, 10, 38, 2, `fill="${HUE.coral[1]}"`)}${rr(130, 76, 10, 30, 2)}${rr(145, 60, 10, 46, 2, `fill="${HUE.coral[1]}"`)}</g><g filter="${d.shadow(HUE.coral[2], 3, 4, 0.36)}">${rr(116, 78, 58, 58, 13, `fill="${d.gel("coral")}"`)}</g>${text("P", 145, 120, 35)}`],
  print: ["third", (d) => `${sheet(d, 72, 6, 78, 64, { rows: 3, head: 0.5, gap: 12, lh: 4.4 })}<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.34)}">${rr(36, 58, 150, 66, 14, `fill="${d.lin(["#8D9AB3", "#3F4B62"])}"`)}</g><circle cx="166" cy="78" r="5.4" fill="${HUE.emerald[0]}"/>${sheet(d, 66, 94, 90, 74, { rows: 3, head: 0.6, gap: 13, lh: 4.6 })}`],
  send_pc: ["third", (d) => `<g filter="${d.shadow("#22356B", 3.5, 4.5, 0.32)}">${rr(34, 16, 142, 92, 10, `fill="${d.lin(["#5A688A", "#25304F"])}"`)}</g>${rr(41, 23, 128, 78, 5, `fill="${d.lin(["#BFE4FF", "#EAF6FF"], 0, 0, 0, 1)}"`)}${stroke("M105 108V126M80 128H130", "#5A688A", 7)}${sheet(d, 78, 32, 50, 62, { rows: 4, head: 0.6, gap: 10, lh: 3.8, r: 4 })}<g filter="${d.shadow(HUE.sky[2], 3, 4, 0.34)}">${rr(146, 66, 44, 80, 9, 'fill="#1E2A4A"')}</g>${rr(150, 72, 36, 66, 5, `fill="${d.gel("sky")}"`)}${stroke("M168 118V92M158 101L168 91L178 101", "#fff", 5)}`],
  backup: ["third", (d) => `<g filter="${d.shadow(HUE.sky[2], 4, 5, 0.3)}"><path d="M66 128C44 128 28 113 28 93C28 75 40 61 57 58.4C62.4 36 81 20 104 20C130 20 151 40 153.4 65.4C167 69 176 81 176 95.4C176 113.4 162 128 144 128Z" fill="${d.gel("sky")}"/></g>${doc(d, 76, 54, 50, 62, "coral", { r: 7, fold: 15 })}${text("PDF", 101, 98, 17)}${badge(d, 146, 116, 20, "emerald", check(2, "#fff", 5.6))}`],

  // Messages ---------------------------------------------------------------------------------
  /** A link that no longer opens: the sheet with its address, and a clock where the padlock would be. */
  link_expired: ["wide", (d) => `${sheet(d, 30, 10, 100, 128, { rows: 4, head: 0.55, gap: 14, lh: 5.2 })}${address(d, 41, 91, 78)}<g filter="${d.shadow(HUE.amber[2], 3.4, 4.4, 0.36)}"><circle cx="142" cy="94" r="33" fill="${d.gel("amber")}"/></g><circle cx="142" cy="94" r="24.5" fill="${d.lin(["#FFFFFF", "#FFF3DC"], 0, 0, 0, 1)}"/>${[0, 90, 180, 270].map((a) => `<rect x="-1.5" y="-21.5" width="3" height="5" rx="1.5" fill="${HUE.amber[1]}" transform="translate(142 94) rotate(${a})"/>`).join("")}${stroke("M142 79V94L152 101", "#33405F", 5)}<circle cx="142" cy="94" r="3.6" fill="${HUE.coral[1]}"/>`],
  /** A link that leads nowhere: the outline of a missing sheet under a magnifier. */
  link_missing: ["wide", (d) => `${rr(30, 10, 100, 128, 8, `fill="#C9D8FF" fill-opacity=".26" stroke="${HUE.cobalt[0]}" stroke-width="2.6" stroke-dasharray="7 6"`)}${bars(43, 27, [48, 74, 60], { gap: 14, h: 5.2, color: "#C3D0EC" })}${address(d, 41, 91, 78)}${lens(d, 132, 74, 29, "sky", 0.94)}${text("?", 132, 88, 40, HUE.sky[1], { weight: 800 })}`],
  /** Handed over: the sheet goes into the envelope, a green tick says it arrived. */
  delivered: ["wide", (d) => `<g filter="${d.shadow(HUE.cobalt[2], 3.4, 4.6, 0.3)}"><path d="M28 66L89 22a10 10 0 0 1 12 0L162 66V130a10 10 0 0 1 -10 10H38a10 10 0 0 1 -10 -10Z" fill="${d.lin(["#5B7DF2", "#2348C9"], 0, 0, 0, 1)}"/></g>${sheet(d, 46, 10, 98, 104, { rows: 5, head: 0.5, gap: 14, lh: 5.2, headColor: HUE.cobalt[1] })}<path d="M28 68L89 107a11 11 0 0 0 12 0L162 68V130a10 10 0 0 1 -10 10H38a10 10 0 0 1 -10 -10Z" fill="${d.lin(["#9DB6FF", "#4B74FF"], 0, 0, 0.2, 1)}"/><path d="M31 137L87.5 111a18 18 0 0 1 15 0L159 137A10 10 0 0 1 152 140H38A10 10 0 0 1 31 137Z" fill="${d.lin(["#7F9EFF", "#2E5BFF"], 0, 0, 0, 1)}"/>${badge(d, 156, 120, 22, "emerald", check(2.2, "#fff", 6))}${spark(22, 34, 8, HUE.amber[0])}${spark(168, 28, 6, HUE.sky[0])}`],
  /** No connection: a grey cloud, its page out of reach. */
  offline: ["third", (d) => `<g filter="${d.shadow(HUE.ink[2], 4, 5, 0.26)}"><path d="M66 124C44 124 28 109 28 89C28 71 40 57 57 54.4C62.400 32 81 16 104 16C130 16 151 36 153.4 61.4C167 65 176 77 176 91.4C176 109.4 162 124 144 124Z" fill="${d.lin(["#D5DCE9", "#9AA6BC", "#7A879F"], 0, 0, 0.5, 1)}"/></g>${stroke("M72 62C81 51 92 46 105 46C118 46 129 51 138 62M86 78C91.500 72 98 69 105 69C112 69 118.5 72 124 78", "#FFFFFF", 7, 'opacity=".92"')}<circle cx="105" cy="96" r="6.5" fill="#fff" opacity=".92"/>${stroke("M66 38L142 112", "#8390A8", 15)}${stroke("M66 38L142 112", "#FFFFFF", 7)}${badge(d, 158, 116, 20, "coral", `${stroke("M0 -8.5V1.500", "#fff", 5.4)}<circle cx="0" cy="9" r="3" fill="#fff"/>`)}`],

  // Large pictures ---------------------------------------------------------------------------
  /** First run: a crooked photo becomes a clean page. */
  /** Desk seen through the camera: the welcome animation lays its page on it (no paper drawn here). */
  desk: ["desk", (d) => {
    const plank = (y, h, a, b) => `<rect x="-20" y="${y}" width="460" height="${h}" fill="${d.lin([a, b], 0, 0, 1, 0.3)}"/><path d="M-20 ${y + h}H440" stroke="#150E09" stroke-width="1.8" opacity=".55"/><path d="M-20 ${y + h + 1.4}H440" stroke="#C9A98A" stroke-width=".8" opacity=".16"/>`;
    const grain = d.add((id) => `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.006 0.17" numOctaves="4" seed="11"/><feColorMatrix values="0 0 0 0 0.09  0 0 0 0 0.05  0 0 0 0 0.03  1.7 0 0 0 -0.62"/></filter>`);
    const soft = (n) => `url(#${d.add((id) => `<filter id="${id}" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${n}"/></filter>`)})`;
    const mug = `<g transform="translate(372 92)"><ellipse cx="10" cy="16" rx="60" ry="56" fill="#0B0704" opacity=".5" filter="${soft(11)}"/>
<path d="M-40 26C-66 34 -84 58 -70 72S-34 66 -24 44" fill="none" stroke="${d.lin(["#F4F6FB", "#B9C4DA"])}" stroke-width="12" stroke-linecap="round"/>
<circle r="52" fill="${d.lin(["#FFFFFF", "#D3DCEE", "#A9B6D0"])}"/><circle r="43.5" fill="${d.lin(["#8E9AB4", "#DDE4F2"])}"/><circle r="41" fill="${d.rad([[0, "#7A4A2A"], [0.62, "#5A3118"], [0.92, "#3A1D0D"], [1, "#2A1408"]], 0.42, 0.38, 0.66)}"/>
<path d="M-28 -14C-20 -28 -2 -33 12 -30" fill="none" stroke="#C89468" stroke-width="3.4" stroke-linecap="round" opacity=".55"/><path d="M-44 -24C-36 -40 -18 -49 0 -49" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".9"/></g>`;
    const biro = `<g transform="translate(30 414) rotate(-63)"><rect x="3" y="4" width="150" height="11" rx="5.5" fill="#080402" opacity=".55" filter="${soft(5)}"/><path d="M0 0L17 -5V5Z" fill="#D8DEEA"/><rect x="16" y="-5.6" width="126" height="11.2" rx="3.5" fill="${d.lin(["#8FACFF", "#3D68FF", "#17309C"], 0, 0, 0, 1)}"/><rect x="92" y="-5.6" width="5" height="11.2" fill="#E9EEF9"/><rect x="104" y="-9.4" width="40" height="4" rx="2" fill="${d.lin(["#FFFFFF", "#B3BFD8"], 0, 0, 0, 1)}"/><rect x="18" y="-3.6" width="70" height="2" rx="1" fill="#fff" opacity=".45"/></g>`;
    return `<g clip-path="${d.clip(rr(0, 0, 412, 470, 0))}"><g transform="rotate(-5 206 235) translate(-24 -30) scale(1.13)">
${plank(-12, 96, "#8D7058", "#59422F")}${plank(84, 104, "#7F634C", "#4C3828")}${plank(188, 100, "#8A6D55", "#523D2C")}${plank(288, 108, "#765B46", "#453324")}${plank(396, 110, "#7E624C", "#4A3727")}
<rect x="-20" y="-20" width="470" height="540" filter="url(#${grain})" opacity=".62"/></g>
<rect width="412" height="470" fill="${d.rad([[0, "#FFE9CC", 0.42], [0.45, "#FFE0B8", 0.12], [1, "#FFE0B8", 0]], 0.2, 0.16, 0.85)}"/>
<g filter="${soft(9)}" opacity=".2"><path d="M-60 60L190 -40L262 -40L-60 118Z" fill="#FFF3DD"/><path d="M-60 150L300 -40L392 -40L-60 236Z" fill="#FFF3DD"/></g>
<rect width="412" height="470" fill="${d.rad([[0, "#0A0705", 0], [0.55, "#0A0705", 0.06], [1, "#0A0705", 0.62]], 0.46, 0.44, 0.76)}"/>
${mug}${biro}<rect width="412" height="120" fill="${d.lin([[0, "#0A0705", 0.5], [1, "#0A0705", 0]], 0, 0, 0, 1)}"/></g>`;
  }],
  /** The welcome animation's page: as photographed, and as scanned. Same layout, so one can wipe into the other. */
  page_raw: ["page", (d) => demoPage(d, false)],
  page_clean: ["page", (d) => demoPage(d, true)],
  /** Storage choice: this phone holds the files. */
  device: ["tall", (d) => `<g filter="${d.shadow("#101828", 7, 8, 0.3)}">${rr(122, 12, 116, 220, 24, `fill="${d.lin(["#475673", "#1D2740"])}"`)}</g>${rr(128, 18, 104, 208, 19, `fill="${d.lin(["#EAF1FF", "#BFD4FF"])}"`)}${rr(163, 24, 34, 8, 4, `fill="#1D2740"`)}
<path d="M142 74a9 9 0 0 1 9-9h22l8 9h28a9 9 0 0 1 9 9v8H142Z" fill="${d.lin(["#3D68FF", "#1F45D8"])}"/>
${at(151, 58, -5, `${paper(d, 0, 0, 44, 56, { r: 5, op: 0.3 })}${rr(7, 9, 20, 4.4, 2.2, `fill="${DARK}"`)}${bars(7, 19, [30, 25, 30], { gap: 8, h: 3.4, color: LINE })}`)}
<g filter="${d.shadow("#1F45D8", 3, 4, 0.34)}">${rr(140, 88, 80, 62, 10, `fill="${d.lin(["#8FACFF", "#4C75FF", "#2A52E8"])}"`)}</g>${rr(150, 134, 30, 5, 2.5, `fill="#fff" opacity=".85"`)}
${rr(140, 162, 80, 26, 8, `fill="#fff"`)}${rr(146, 167, 16, 16, 4, `fill="${d.gel("coral")}"`)}${bars(168, 169, [38, 24], { gap: 7, h: 4, color: "#AFC0E4" })}${rr(140, 194, 80, 26, 8, `fill="#fff"`)}${rr(146, 199, 16, 16, 4, `fill="${d.gel("coral")}"`)}${bars(168, 201, [32, 26], { gap: 7, h: 4, color: "#AFC0E4" })}
${badge(d, 240, 128, 25, "emerald", `<rect x="-9.5" y="-3" width="19" height="14.5" rx="3.6" fill="#fff"/><path d="M-5.6 -3V-6.4a5.6 5.6 0 0 1 11.2 0V-3" fill="none" stroke="#fff" stroke-width="3.2"/><circle cx="0" cy="4" r="2.4" fill="#067647"/>`)}${spark(92, 66, 11, HUE.cobalt[0])}${spark(284, 58, 8, HUE.cobalt[0])}`],
  hero: ["hero", (d) => {
    const desk = d.clip(rr(56, 44, 292, 274, 26));
    const quad = "M112 118L276 84L306 276L92 292Z";
    const row = (y0, x0, x1, k = 1) => stroke(`M${x0} ${y0}L${f(x0 + (x1 - x0) * k)} ${f(y0 - (x1 - x0) * k * 0.13)}`, "#8C7D64", 5.5);
    return `<g filter="${d.shadow("#22356B", 10, 12, 0.3)}">${rr(56, 44, 292, 274, 26, `fill="${d.lin(["#8A7562", "#5A4A3D", "#3D322A"])}"`)}</g>
<g clip-path="${desk}">${[70, 118, 172, 214, 262, 300].map((y, i) => stroke(`M40 ${y}C130 ${y - 14 + i * 3} 240 ${y + 12 - i * 2} 370 ${y - 6}`, "#2E251E", 2, 'opacity=".28"')).join("")}
<path d="${quad}" transform="translate(6 10)" fill="#120D08" opacity=".45" filter="${d.shadow("#000000", 6, 10, 0.5)}"/>
<path d="${quad}" fill="${d.lin(["#F2E8D3", "#D9CBB0", "#A79673"], 0, 0, 1, 1)}"/>
${row(150, 134, 206, 1)}${[0, 1, 2, 3, 4, 5, 6].map((i) => row(174 + i * 17, 131 - i * 2.6, 272 + i * 3, [1, 0.92, 1, 0.58, 1, 0.96, 0.7][i])).join("")}
<path d="M210 44H348V318H258C300 240 250 130 210 44Z" fill="${d.lin([[0, "#1A120B", 0.42], [1, "#1A120B", 0.1]], 1, 0, 0, 1)}"/></g>
<path d="${quad}" fill="${HUE.cobalt[1]}" fill-opacity=".12" stroke="#6B8CFF" stroke-width="4.5" stroke-linejoin="round"/>
${[[112, 118], [276, 84], [306, 276], [92, 292]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9" fill="#fff" stroke="#3D68FF" stroke-width="4.5"/>`).join("")}
${paper(d, 330, 22, 236, 322, { r: 14, op: 0.4 })}
${rr(356, 52, 124, 15, 7.5, `fill="#24345F"`)}${rr(356, 76, 78, 9, 4.5, `fill="${HUE.cobalt[0]}"`)}
${bars(356, 106, [184, 172, 184, 120], { gap: 18, h: 8, color: "#A9B9DD" })}
${table(d, 356, 184, 184, 4, 3, { rh: 18, head: "cobalt" })}
${bars(356, 274, [104, 88], { gap: 18, h: 8, color: "#A9B9DD" })}${stroke("M356 318C366 300 374 300 372 312S386 306 392 304 398 316 410 306 424 304 432 308", HUE.cobalt[1], 4)}${seal(500, 296, 25)}
${badge(d, 336, 182, 29, "cobalt", stroke("M-11 0H10M2 -9L11 0L2 9", "#fff", 5.5))}
${badge(d, 560, 330, 21, "emerald", check(1.7, "#fff", 4.6))}${spark(592, 74, 17, HUE.amber[1])}${spark(40, 40, 11, HUE.cobalt[0])}${spark(604, 118, 8, HUE.cobalt[0])}`;
  }],
  /** AI page header. */
  ai: ["ai", (d) => `<ellipse cx="180" cy="210" rx="140" ry="20" fill="${d.rad([[0, "#1D2B66", 0.34], [0.6, "#1D2B66", 0.12], [1, "#1D2B66", 0]])}"/><g filter="${d.shadow("#2A1E7A", 10, 12, 0.42)}" transform="rotate(-8 180 120)">${rr(112, 48, 136, 136, 40, `fill="${d.lin(["#9B8CFF", "#5E5BFF", "#2F4BE8"])}"`)}</g><g transform="rotate(-8 180 120)">${rr(120, 54, 120, 58, 30, `fill="${d.lin([[0, "#fff", 0.38], [1, "#fff", 0]], 0, 0, 0, 1)}"`)}${spark(176, 122, 42, "#fff")}${spark(222, 82, 14, "#fff", 0.95)}</g>
${at(26, 92, -10, `${paper(d, 0, 0, 78, 94, { r: 10 })}${rr(12, 14, 34, 7, 3.5, `fill="${DARK}"`)}${bars(12, 32, [54, 46, 54, 30], { gap: 14, h: 6, color: LINE })}`)}
${at(258, 34, 9, `${paper(d, 0, 0, 78, 58, { r: 13 })}${text("Aa", 24, 37, 21, HUE.cobalt[1])}${text("文", 54, 37, 20, HUE.violet[1])}`)}
${at(268, 128, -5, `${paper(d, 0, 0, 74, 50, { r: 13 })}<circle cx="24" cy="25" r="12" fill="${d.gel("emerald")}"/><g transform="translate(24 25)">${check(0.95, "#fff", 3)}</g>${bars(43, 19, [20, 14], { gap: 11, h: 5, color: LINE })}`)}
${spark(96, 40, 12, HUE.amber[1])}${spark(330, 112, 9, HUE.pink[0])}`],
};
