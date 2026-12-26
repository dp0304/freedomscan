/**
 * 试卷 exam paper: printed questions + figures + answer blanks, overlaid with handwriting in blue
 * ballpoint, black gel pen and pencil, plus red teacher marks. Each ink is its own GT layer.
 */
import { Rng } from "../rng.ts";
import { cross, type DocSpec, FONTS, handCircle, hw, INK, jitterPath, pageHtml, svgLayer, tick, withViewBox } from "./common.ts";

export function examDoc(): DocSpec {
  const rng = new Rng("doc:exam");
  const W = 210;
  const H = 297;
  const L = 20;
  const t = (y: number, html: string, x = L, extra = "") =>
    `<div class="q" style="left:${x}mm;top:${y}mm;${extra}">${html}</div>`;
  const printed = [
    `<div class="q ttl" style="left:0;width:${W}mm;top:12mm;text-align:center">样本中学 2026—2027 学年第一学期期中测试（样本）</div>`,
    `<div class="q" style="left:0;width:${W}mm;top:20.5mm;text-align:center;font-family:${FONTS.hei};font-size:12.5pt">八年级　数学　试卷　SPECIMEN</div>`,
    `<div class="q" style="left:0;width:${W}mm;top:27mm;text-align:center;font-family:${FONTS.kai};font-size:10pt">（满分 100 分，考试时间 90 分钟　本试卷为扫描测试样本）</div>`,
    t(36, "姓名：<u class='bl' style='width:34mm'></u>　班级：<u class='bl' style='width:24mm'></u>　学号：<u class='bl' style='width:22mm'></u>　得分：<u class='bl' style='width:18mm'></u>"),
    t(45, "一、选择题（每小题 4 分，共 16 分）", L, `font-family:${FONTS.hei};font-weight:600`),
    t(52, "1. 下列各数中，是无理数的是"),
    t(52, "（　　　）", 168),
    t(58.5, "A. 3.14　　　　　B. 22/7　　　　　C. √2　　　　　D. 0.333…", L + 5),
    t(66, "2. 下列运算正确的是"),
    t(66, "（　　　）", 168),
    t(72.5, "A. a² · a³ = a⁶　　B. (a²)³ = a⁵　　C. a⁶ ÷ a² = a⁴　　D. 2a + 3b = 5ab", L + 5),
    t(80, "3. 若点 P(m − 1, 2) 在 y 轴上，则 m 的值为"),
    t(80, "（　　　）", 168),
    t(86.5, "A. −1　　　　　　B. 0　　　　　　　C. 2　　　　　　D. 1", L + 5),
    t(94, "4. 一组数据 3，5，5，7，10 的众数是"),
    t(94, "（　　　）", 168),
    t(100.5, "A. 5　　　　　　　B. 6　　　　　　　C. 7　　　　　　D. 10", L + 5),
    t(109, "二、填空题（每小题 4 分，共 16 分）", L, `font-family:${FONTS.hei};font-weight:600`),
    t(116, "5. 若 x + 3 = 7，则 x = <u class='bl' style='width:24mm'></u>。"),
    t(124, "6. 分解因式：a² − 9 = <u class='bl' style='width:40mm'></u>。"),
    t(132, "7. 一次函数 y = 2x − 1 的图像不经过第 <u class='bl' style='width:22mm'></u> 象限。"),
    t(140, "8. 在 Rt△ABC 中，∠C = 90°，AC = 3，BC = 4，则 AB = <u class='bl' style='width:20mm'></u>。"),
    t(149, "三、解答题（共 68 分）", L, `font-family:${FONTS.hei};font-weight:600`),
    t(156, "9.（10 分）解方程组：　2x + y = 7，　x − y = 2。"),
    t(201, "10.（12 分）如图，在 Rt△ABC 中，∠ACB = 90°，D 是 AB 的中点。"),
    t(207.5, "求证：CD = ½ AB。", L + 6),
    t(247, "11.（12 分）二次函数 y = x² − 2x − 3 的图像如图所示。"),
    t(253.5, "(1) 求顶点坐标；(2) 当 y < 0 时，求 x 的取值范围。", L + 6),
    `<div class="q" style="left:0;width:${W}mm;top:286mm;text-align:center;font-size:9pt">第 1 页（共 4 页）　　样本 SPECIMEN · 仅供扫描测试</div>`,
  ].join("");
  // Figures (printed): right triangle with midpoint, and a parabola on axes.
  const tri = `<g stroke="#111" stroke-width="0.3" fill="none">
<polygon points="150,240 196,240 150,212"/><polyline points="150,236.5 153.5,236.5 153.5,240"/>
<line x1="150" y1="240" x2="173" y2="226"/></g>
<g font-family="${FONTS.times}" font-style="italic" font-size="4.2" fill="#111"><text x="146" y="211">A</text><text x="197" y="244">B</text><text x="146" y="244">C</text><text x="173.5" y="224">D</text></g>`;
  const ax = 160;
  const ay = 268;
  let para = "";
  for (let i = 0; i <= 40; i++) {
    const x = -1.6 + (i / 40) * 5.2;
    const y = x * x - 2 * x - 3;
    para += `${i ? "L" : "M"}${(ax + x * 6).toFixed(2)},${(ay - y * 4).toFixed(2)} `;
  }
  const graph = `<g stroke="#111" stroke-width="0.25" fill="none">
<line x1="${ax - 14}" y1="${ay}" x2="${ax + 30}" y2="${ay}"/><polyline points="${ax + 28},${ay - 1} ${ax + 30},${ay} ${ax + 28},${ay + 1}"/>
<line x1="${ax}" y1="${ay + 19}" x2="${ax}" y2="${ay - 16}"/><polyline points="${ax - 1},${ay - 14} ${ax},${ay - 16} ${ax + 1},${ay - 14}"/>
<path d="${para}" stroke-width="0.35"/></g>
<g font-family="${FONTS.times}" font-style="italic" font-size="3.6" fill="#111"><text x="${ax + 29}" y="${ay + 4}">x</text><text x="${ax + 1.5}" y="${ay - 14}">y</text><text x="${ax - 3.6}" y="${ay + 3.6}">O</text>
<text x="${ax - 8.6}" y="${ay + 4}">−1</text><text x="${ax + 17.2}" y="${ay + 4}">3</text></g>`;
  // Handwriting --------------------------------------------------------------------------
  const blue = (s: string, x: number, y: number, size = 13) =>
    hw(rng, s, { x, y, size, font: FONTS.hwCn, color: INK.blueBall, layer: "hwblue", jitter: 0.9 });
  const black = (s: string, x: number, y: number, size = 13) =>
    hw(rng, s, { x, y, size, font: FONTS.hwCn2, color: INK.black, layer: "hwblack", jitter: 0.9, weight: 500 });
  const pencil = (s: string, x: number, y: number, size = 11.5) =>
    hw(rng, s, { x, y, size, font: FONTS.hwCn, color: INK.pencil, layer: "hwpencil", jitter: 1, filter: "pencilTex" });
  const redT = (s: string, x: number, y: number, size = 15) =>
    hw(rng, s, { x, y, size, font: FONTS.hwEn, color: INK.red, layer: "hwred", jitter: 0.6, weight: 700 });
  const handwriting = [
    black("样本同学", 33, 34.3, 14),
    blue("八(3)班", 76, 34.6, 13),
    black("0815", 112, 34.6, 13),
    blue("C", 172.5, 51.7, 15),
    blue("B", 172.5, 65.7, 15),
    black("C", 172.5, 79.7, 15),
    pencil("A", 172.8, 94, 15),
    blue("4", 64, 115.2, 14),
    blue("(a+3)(a−3)", 74, 123.4, 13),
    black("二", 90, 131.2, 14),
    blue("5", 122, 139.2, 14),
    blue("解：① + ② 得　3x = 9", 26, 163, 13),
    blue("∴ x = 3", 32, 171, 13),
    blue("把 x = 3 代入 ②，得 3 − y = 2，∴ y = 1", 26, 179, 13),
    blue("∴ 原方程组的解为 x = 3，y = 1", 26, 187, 13),
    black("证明：延长 CD 到 E，使 DE = CD，连接 AE、BE。", 26, 215, 12.5),
    black("∵ AD = BD，CD = DE，∴ 四边形 ACBE 是平行四边形", 26, 222.5, 12.5),
    black("又 ∠ACB = 90°，∴ ACBE 是矩形，", 26, 230, 12.5),
    black("∴ AB = CE = 2CD，即 CD = ½ AB。", 26, 237.5, 12.5),
    blue("(1) y = (x − 1)² − 4，顶点 (1, −4)", 26, 261, 12.5),
    blue("(2) −1 < x < 3", 26, 269, 12.5),
    pencil("7−2=5", 118, 165, 11),
    pencil("3×3=9", 118, 172, 11),
    pencil("Δ=4+12=16", 108, 276, 11),
    redT("86", 170, 30.5, 22),
    redT("−2", 140, 228, 14),
    redT("10", 118, 182, 16),
    hw(rng, "注意书写格式！", { x: 96, y: 239, size: 12, font: FONTS.hwCn, color: INK.red, layer: "hwred", jitter: 0.7 }),
  ].join("");
  const redMarks = [
    tick(rng, 186, 53, 6),
    cross(rng, 186, 67.5, 5.5),
    tick(rng, 186, 81, 6),
    tick(rng, 186, 95, 6),
    tick(rng, 108, 117, 5.5),
    tick(rng, 125, 125, 5.5),
    cross(rng, 118, 133, 5),
    tick(rng, 146, 141, 5.5),
    tick(rng, 112, 186, 7),
    handCircle(rng, 179, 34.5, 9, 6),
    handCircle(rng, 74, 226, 30, 4.2),
  ]
    .map((d) => `<path d="${d}" fill="none" stroke="${INK.red}" stroke-width="0.55" stroke-linecap="round" stroke-linejoin="round"/>`)
    .join("");
  const pencilMarks = [
    `<path d="${jitterPath(rng, [[150, 240], [161.5, 233], [173, 226], [184.5, 219], [196, 212]], 0.25)}" stroke-dasharray="1.6 1.2"/>`,
    `<path d="${jitterPath(rng, [[196, 212], [196, 240]], 0.2)}"/>`,
    `<path d="${jitterPath(rng, [[150, 212], [196, 212]], 0.2)}"/>`,
    `<text x="192.5" y="210" font-family="${FONTS.hwEn}" font-size="4.2" stroke="none" fill="${INK.pencil}">E</text>`,
    `<path d="${jitterPath(rng, [[ax + 6, ay - 18], [ax + 6, ay + 18]], 0.25)}" stroke-dasharray="1.4 1"/>`,
    `<path d="${jitterPath(rng, [[ax - 6, ay + 0.4], [ax + 2, ay + 0.8], [ax + 10, ay + 0.6], [ax + 18, ay + 0.3]], 0.15)}" stroke-width="0.6"/>`,
  ].join("");
  const css = `
.q { position:absolute; font-family:${FONTS.song}; font-size:10.5pt; line-height:1.3; white-space:nowrap; color:#111; }
.ttl { font-family:${FONTS.song}; font-weight:700; font-size:15pt; letter-spacing:1pt; }
u.bl { display:inline-block; border-bottom:0.25mm solid #111; text-decoration:none; height:1em; vertical-align:-0.15em; }
`;
  const body = `
<div class="L-print">${printed}${svgLayer("print", tri + graph).replace('class="layer L-print"', 'class="layer"')}</div>
${svgLayer("hwpencil", `<g fill="none" stroke="${INK.pencil}" stroke-width="0.32" style="filter:url(#pencilTex)">${pencilMarks}</g>`)}
${handwriting}
${svgLayer("hwred", redMarks)}`;
  return {
    id: "exam",
    title: "试卷 Exam paper (print + blue/black/pencil answers + red marks)",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#ffffff", css, body }), W, H),
    masks: ["print", "hwblue", "hwblack", "hwpencil", "hwred"],
    extraRenders: { blank: "blank", keepred: "keepred" },
    paper: [255, 255, 255],
    kind: "paper",
  };
}
