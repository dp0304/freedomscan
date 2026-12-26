/** Synthetic pages and layers for the browser tests and the developer pages. No real people or companies. */
import { drawText, layoutText } from "../src/paint/text.ts";
import type { InkStroke, Layer } from "../src/types.ts";

type G = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

/** A printed agreement in Traditional Chinese, A4, `width` px wide. */
export function agreementPage(width: number): HTMLCanvasElement {
  const c = canvas(width, (width * 297) / 210);
  const g = c.getContext("2d") as G;
  const k = width / 1000;
  g.scale(k, k);
  g.fillStyle = "#fdfdfb";
  g.fillRect(0, 0, 1000, 1500);
  const put = (text: string, x: number, y: number, size: number, o: Partial<Parameters<typeof layoutText>[1]> = {}, color = "#1b1d22") => {
    const l = layoutText(text, { font: "serif", size, lineHeight: 1.7, ...o });
    drawText(g, l, x, y, { color });
    return y + l.height;
  };
  put("房屋租賃契約書", 100, 84, 44, { maxWidth: 800, align: "center", weight: 700, letterSpacing: 0.12 });
  put("編號：FS-2026-0412", 100, 160, 19, { maxWidth: 800, align: "right" }, "#555a64");
  let y = 214;
  const body = [
    "立契約書人：出租人（以下簡稱甲方）與承租人（以下簡稱乙方），茲因房屋租賃事宜，雙方同意訂立本契約，條款如下：",
    "第一條　租賃標的：座落於示範市範例路 100 號 5 樓之 2，面積約 82.5 平方公尺，含家具清單所列之物品。",
    "第二條　租賃期間：自 2026 年 5 月 1 日起至 2027 年 4 月 30 日止，計一年。期滿未續約者，乙方應即遷出並交還房屋。",
    "第三條　租金：每月新台幣 28,500 元整，乙方應於每月 5 日前以匯款方式支付；押金為二個月租金，計 57,000 元。",
    "第四條　乙方應以善良管理人之注意，保管並使用房屋及附屬設備；非經甲方書面同意，不得轉租或出借他人。",
    "第五條　本契約一式兩份，由雙方各執一份為憑。This agreement is made in two copies, one for each party.",
  ];
  for (const p of body) y = put(p, 100, y, 21, { maxWidth: 800, align: "justify", lineHeight: 1.75 }) + 9;
  // Table
  const rows = [
    ["項目", "金額（元）", "付款日", "備註"],
    ["第一期租金", "28,500", "2026/05/05", "含管理費"],
    ["押金", "57,000", "2026/05/01", "期滿無息退還"],
    ["鑰匙保證金", "1,000", "2026/05/01", ""],
  ];
  const cols = [0, 230, 410, 590, 800];
  y += 14;
  g.strokeStyle = "#3a3d44";
  g.lineWidth = 1.4;
  rows.forEach((r, i) => {
    if (i === 0) {
      g.fillStyle = "#eceae4";
      g.fillRect(100, y, 800, 42);
    }
    r.forEach((t, j) => put(t, 100 + (cols[j] as number) + 12, y + 5, 19, i === 0 ? { weight: 700 } : {}));
    g.strokeRect(100, y, 800, 42);
    y += 42;
  });
  for (const x of cols.slice(1, 4)) {
    g.beginPath();
    g.moveTo(100 + x, y - 42 * rows.length);
    g.lineTo(100 + x, y);
    g.stroke();
  }
  y += 44;
  put("甲方（簽章）：", 100, y, 21);
  put("乙方（簽章）：", 520, y, 21);
  g.beginPath();
  g.moveTo(250, y + 34);
  g.lineTo(480, y + 34);
  g.moveTo(670, y + 34);
  g.lineTo(900, y + 34);
  g.stroke();
  y += 84;
  put("日期：　　　年　　　月　　　日", 100, y, 21);
  put("□ 同意　□ 不同意　提供電子副本", 520, y, 21);
  put("第 1 頁，共 2 頁", 100, 1352, 17, { maxWidth: 800, align: "center" }, "#6b707a");
  return c;
}

/** A handwritten-looking signature as strokes (loops and a flourish), in a w × h box at x, y. */
export function signatureStrokes(x: number, y: number, w: number, h: number, width: number, color: string): InkStroke[] {
  const line = (f: (t: number) => [number, number, number], n: number): InkStroke => {
    const points: number[] = [];
    for (let i = 0; i <= n; i++) {
      const [px, py, p] = f(i / n);
      points.push(x + px * w, y + py * h, p);
    }
    return { tool: "pen", color, width, points };
  };
  return [
    line((t) => [0.05 + 0.3 * t + 0.1 * Math.sin(t * 9), 0.5 + 0.42 * Math.cos(t * 8.4) * (1 - t * 0.5), 0.35 + 0.35 * Math.abs(Math.sin(t * 9))], 60),
    line((t) => [0.34 + 0.4 * t + 0.035 * Math.sin(t * 28), 0.55 + 0.2 * Math.cos(t * 28) * (1 - t * 0.4), 0.3 + 0.35 * Math.abs(Math.cos(t * 14))], 80),
    line((t) => [0.12 + 0.86 * t, 0.86 - 0.3 * t + 0.12 * Math.sin(t * 5), 0.6 - 0.45 * t], 40),
  ];
}

/** Signature as a picture with a transparent background, black ink. */
export function signatureImage(width = 900): HTMLCanvasElement {
  const c = canvas(width, width * 0.42);
  const g = c.getContext("2d") as G;
  g.fillStyle = "#111";
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const s of signatureStrokes(0.02 * width, 0.04 * width, width * 0.95, width * 0.33, width * 0.014, "#111")) {
    for (let i = 3; i < s.points.length; i += 3) {
      g.lineWidth = s.width * (0.4 + 1.2 * (s.points[i + 2] as number));
      g.beginPath();
      g.moveTo(s.points[i - 3] as number, s.points[i - 2] as number);
      g.lineTo(s.points[i] as number, s.points[i + 1] as number);
      g.stroke();
    }
  }
  return c;
}

/** Round red company stamp of a made-up company, transparent background. */
export function stampImage(size = 700): HTMLCanvasElement {
  const c = canvas(size, size);
  const g = c.getContext("2d") as G;
  const r = size / 2;
  g.translate(r, r);
  g.strokeStyle = g.fillStyle = "#c8201c";
  g.lineWidth = size * 0.025;
  g.beginPath();
  g.arc(0, 0, r * 0.94, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const q = i % 2 === 0 ? r * 0.28 : r * 0.11;
    g.lineTo(Math.cos(a) * q, Math.sin(a) * q);
  }
  g.fill();
  const text = [..."示範自由掃描有限公司"];
  text.forEach((ch, i) => {
    g.save();
    g.rotate(((i - (text.length - 1) / 2) * 25 * Math.PI) / 180);
    const l = layoutText(ch, { font: "serif", size: size * 0.12, weight: 700, lineHeight: 1 });
    drawText(g, l, -l.width / 2, -r * 0.84, { color: "#c8201c" });
    g.restore();
  });
  const l = layoutText("合同專用章", { font: "serif", size: size * 0.08, weight: 700, lineHeight: 1 });
  drawText(g, l, -l.width / 2, r * 0.48, { color: "#c8201c" });
  return c;
}

/** One of everything the painter knows, on the agreement page. */
export function sampleLayers(): Layer[] {
  const box = (cx: number, cy: number, w: number, h: number, rotation = 0) => ({ cx, cy, w, h, rotation });
  const shape = (id: string, s: string, b: ReturnType<typeof box>, stroke: string | null, strokeWidth: number, fill: string | null = null, more: object = {}): Layer =>
    ({ id, kind: "shape", shape: s, ...b, stroke, strokeWidth, fill, ...more }) as Layer;
  return [
    { id: "wm", kind: "watermark", text: "僅供示範使用", font: "sans", weight: 700, color: "#2E5BFF", size: 34, rotation: -30, mode: "tile", gapX: 110, gapY: 90, opacity: 0.13 },
    shape("hl", "highlight", box(360, 482, 232, 28), null, 0, "#FFD60A"),
    shape("un", "underline", box(242, 600, 202, 32), "#E5484D", 4),
    shape("st", "strikeout", box(739, 317, 192, 28), "#E5484D", 4),
    shape("rc", "rect", box(304, 829, 400, 40), "#E5484D", 4),
    shape("ov", "oval", box(565, 787, 122, 44), "#2E5BFF", 4.5),
    shape("ar", "arrow", box(700, 742, 170, 30, 156), "#E5484D", 8),
    shape("ck", "check", box(533, 1034, 34, 34), "#0A7A4B", 5.5),
    shape("cx", "cross", box(620, 1038, 24, 24), "#D1281C", 4),
    shape("rd", "redact", box(507, 317, 248, 28), null, 0, "#111111"),
    shape("ms", "mosaic", box(322, 518, 112, 30), null, 0),
    { id: "stamp", kind: "image", role: "stamp", asset: "stamp", ...box(372, 948, 176, 176, -8), blend: "multiply", opacity: 0.9 },
    { id: "sig", kind: "image", role: "signature", asset: "signature", tint: "#12329B", ...box(790, 938, 214, 90, -3) },
    { id: "t1", kind: "text", text: "已核對 Checked\n2026-12-22", font: "hand", size: 30, weight: 400, color: "#D1281C", align: "left", ...box(190, 1180, 10, 10, -4) },
    { id: "t2", kind: "text", text: "請於簽名前確認租期與金額，如有疑問請先聯絡承辦人。", font: "sans", size: 20, weight: 500, color: "#101828", align: "left", wrap: true, background: "#FFF3BF", ...box(780, 1210, 230, 80) },
    { id: "t3", kind: "text", text: "5 1", role: "cell", font: "mono", size: 22, weight: 500, color: "#12329B", align: "left", letterSpacing: 0.95, ...box(339, 1036, 129, 30) },
    { id: "ink", kind: "ink", strokes: [{ tool: "marker", color: "#30D158", width: 26, points: [102, 645, 0.5, 200, 647, 0.5, 400, 644, 0.5, 572, 646, 0.5] }, ...signatureStrokes(470, 1130, 190, 60, 4.5, "#101828"), { tool: "eraser", color: "#000", width: 14, points: [560, 1110, 0.5, 570, 1200, 0.5] }] },
    { id: "m1", kind: "margin", text: "{title}", at: "top-left", font: "sans", size: 15, weight: 400, color: "#667085" },
    { id: "m2", kind: "margin", text: "{date}　{page} / {pages}", at: "top-right", font: "sans", size: 15, weight: 400, color: "#667085" },
  ];
}
