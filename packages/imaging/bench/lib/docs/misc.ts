/** Book spread, whiteboard, long receipt, tablet screen showing a document. */
import { Rng } from "../rng.ts";
import { type DocSpec, esc, FONTS, hw, jitterPath, pageHtml, svgLayer, withViewBox } from "./common.ts";

const BOOK_TEXT = [
  "印刷术发明以前，书籍全靠手工抄写，一部书往往要耗费抄写者数月乃至数年的时间。抄本之间难免出现讹误，同一部书的不同抄本常常互有出入，后人校勘古籍，很大一部分工作就是比对这些差异。",
  "雕版印刷出现之后，一块书版可以反复刷印成百上千次，书籍的成本大大降低，知识的传播也随之加快。活字印刷进一步提高了排版的灵活性，但由于汉字数量庞大，雕版在很长一段时间内仍然占据主流。",
  "到了今天，复印机和扫描仪让复制一页文字变得轻而易举。手机摄像头的普及，更是让每个人口袋里都装着一台“扫描仪”。然而，拍照并不等于扫描：照片里的纸张是倾斜的、弯曲的，光线也并不均匀。",
  "书本尤其难以处理。装订线附近的纸面向下弯曲，文字行随之变成弧线；靠近书脊的地方往往落在阴影里；为了压住书页，拍摄者的手指还会出现在画面边缘。把这样一张照片还原成平整、干净的扫描件，需要估计纸面的三维形状。",
  "常见的做法是先检测文字行，再根据文字行的弯曲程度反推纸面的曲率，最后把弯曲的页面展平。展平之后，还要去除书脊阴影、擦除手指，并把背景统一为白色，这样得到的页面才适合阅读、打印和文字识别。",
  "本页内容为扫描测试样本（SPECIMEN），仅用于评估书本模式的展平、分页、去手指等功能，不涉及任何真实出版物。",
];

export function bookDoc(): DocSpec {
  const W = 296;
  const H = 210;
  const page = (x: number, paras: string[], num: number, head: string, fig: boolean) => `
<div class="hdr" style="left:${x + 18}mm">${esc(head)}</div>
<div class="txt" style="left:${x + 18}mm">${paras.map((p) => `<p>${esc(p)}</p>`).join("")}${
    fig
      ? `<div class="fig"><svg viewBox="0 0 100 40" style="width:100%;height:100%"><rect x="1" y="1" width="98" height="38" fill="none" stroke="#333" stroke-width="0.4"/><path d="M8,32 L25,14 L40,26 L58,8 L75,22 L92,12" fill="none" stroke="#333" stroke-width="0.6"/><circle cx="58" cy="8" r="1.6" fill="#333"/></svg></div><div class="cap">图 3-1　纸面曲率示意（样本）</div>`
      : ""
  }</div>
<div class="num" style="left:${x}mm">— ${num} —</div>`;
  const css = `
.hdr { position:absolute; top:12mm; width:112mm; font-family:${FONTS.kai}; font-size:8.5pt; color:#333; border-bottom:0.2mm solid #555; padding-bottom:1mm; }
.txt { position:absolute; top:20mm; width:112mm; font-family:${FONTS.song}; font-size:10.5pt; line-height:1.78; text-align:justify; }
.txt p { margin:0 0 0.6mm; text-indent:2em; }
.fig { width:100mm; height:36mm; margin:2mm auto 0; }
.cap { text-align:center; font-family:${FONTS.kai}; font-size:8.5pt; }
.num { position:absolute; top:197mm; width:148mm; text-align:center; font-family:${FONTS.times}; font-size:9pt; }
`;
  const body = `<div class="L-print">
${page(0, [BOOK_TEXT[0], BOOK_TEXT[1], BOOK_TEXT[2], BOOK_TEXT[3], BOOK_TEXT[0]], 86, "第三章　从抄本到扫描件（样本）", false)}
${page(148, [BOOK_TEXT[4], BOOK_TEXT[1], BOOK_TEXT[5]], 87, "自由扫描测试样本 · SPECIMEN", true)}
</div>`;
  return {
    id: "book",
    title: "书本 Book spread (2 pages, curl + gutter + fingers in scene)",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#fbf8f0", css, body }),
    masks: ["print"],
    paper: [251, 248, 240],
    kind: "book",
  };
}

export function whiteboardDoc(): DocSpec {
  const rng = new Rng("doc:whiteboard");
  const W = 1500;
  const H = 1000;
  const m = (s: string, x: number, y: number, size: number, color: string, font = FONTS.marker) =>
    hw(rng, s, { x, y, size, font, color, layer: "print", jitter: 1.1, weight: 600 });
  const ghost = (s: string, x: number, y: number, size: number) =>
    hw(rng, s, { x, y, size, font: FONTS.marker, color: "#d9dadb", layer: "ghost", jitter: 1.2 });
  const box = (x: number, y: number, w: number, h: number, c: string) =>
    `<path d="${jitterPath(rng, [[x, y], [x + w, y + 2], [x + w - 1, y + h], [x + 1, y + h - 1], [x, y]], 2.5)}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round"/>`;
  const arrow = (x1: number, y1: number, x2: number, y2: number, c: string) => {
    const a = Math.atan2(y2 - y1, x2 - x1);
    const hx = (k: number) => x2 - 28 * Math.cos(a + k);
    const hy = (k: number) => y2 - 28 * Math.sin(a + k);
    return `<path d="${jitterPath(rng, [[x1, y1], [(x1 + x2) / 2, (y1 + y2) / 2 + 6], [x2, y2]], 3)} M${hx(0.45)},${hy(0.45)} L${x2},${y2} L${hx(-0.45)},${hy(-0.45)}" fill="none" stroke="${c}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`;
  };
  const body = `
${ghost("old: Q3 retro notes ...", 820, 610, 110)}${ghost("TODO 样本", 140, 820, 120)}
${m("Sprint 样本 Planning — W51", 70, 50, 190, "#15171c")}
${m("1. 扫描质量 bench ✔", 90, 230, 140, "#1b3fa8")}
${m("2. 去手写 / 试卷模式", 90, 360, 140, "#1b3fa8")}
${m("3. 书本展平 dewarp", 90, 490, 140, "#15171c")}
${m("DEADLINE 12/31 !", 980, 820, 150, "#c8202a")}
${svgLayer(
  "print",
  box(820, 240, 250, 150, "#1d7a3e") +
    box(1170, 240, 250, 150, "#1d7a3e") +
    box(995, 520, 250, 150, "#1d7a3e") +
    arrow(1072, 315, 1165, 315, "#1d7a3e") +
    arrow(945, 395, 1040, 515, "#1d7a3e") +
    arrow(1295, 395, 1200, 515, "#1d7a3e") +
    `<path d="${jitterPath(rng, [[960, 800], [1250, 780], [1450, 830], [1440, 960], [1100, 975], [950, 930], [960, 800]], 6)}" fill="none" stroke="#c8202a" stroke-width="5"/>`,
)}
${m("UI", 905, 270, 120, "#1d7a3e")}${m("lib", 1240, 270, 120, "#1d7a3e")}${m("QA", 1070, 550, 120, "#1d7a3e")}
<div class="abs L-print" style="left:60mm;top:960mm;font-family:${FONTS.arial};font-size:40pt;color:#999">样本 SPECIMEN whiteboard</div>`;
  return {
    id: "whiteboard",
    title: "白板 Whiteboard with markers, ghosting",
    widthMm: W,
    heightMm: H,
    dpi: 50.8,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 50.8, paper: "#f4f5f3", css: "", body }), W, H),
    masks: ["print", "ghost"],
    targetClass: "target",
    paper: [244, 245, 243],
    kind: "board",
  };
}

export function receiptDoc(): DocSpec {
  const rng = new Rng("doc:receipt");
  const W = 80;
  const H = 330;
  const items: [string, number, number][] = [
    ["样本牛奶 1L", 2, 12.8],
    ["测试面包 全麦", 1, 9.9],
    ["示例鸡蛋 10枚", 1, 13.5],
    ["样本大米 5kg", 1, 39.9],
    ["测试食用油 1.8L", 1, 29.9],
    ["示例酸奶 4杯", 2, 15.6],
    ["样本苹果 (kg)", 1.35, 11.8],
    ["测试香蕉 (kg)", 0.92, 6.98],
    ["示例矿泉水 550ml", 6, 2.0],
    ["样本纸巾 10包", 1, 19.9],
    ["测试洗衣液 2kg", 1, 32.5],
    ["示例牙膏 120g", 2, 12.9],
    ["样本巧克力", 3, 7.5],
    ["测试薯片 原味", 2, 8.9],
    ["示例咖啡 速溶", 1, 45.0],
    ["样本茶叶 绿茶", 1, 58.0],
    ["测试番茄 (kg)", 0.78, 8.6],
    ["示例黄瓜 (kg)", 0.55, 6.4],
    ["样本豆腐", 2, 3.5],
    ["测试鸡胸肉 (kg)", 0.62, 26.8],
    ["示例电池 AA*4", 1, 16.9],
    ["样本购物袋", 1, 0.5],
  ];
  let total = 0;
  const rows = items
    .map(([n, q, p], i) => {
      const amt = Math.round(q * p * 100) / 100;
      total += amt;
      return `<div class="it"><span>${String(i + 1).padStart(2, "0")} ${esc(n)}</span></div><div class="it2"><span>${q} × ${p.toFixed(2)}</span><span>${amt.toFixed(2)}</span></div>`;
    })
    .join("");
  const bars: string[] = [];
  let x = 0;
  for (let i = 0; i < 70; i++) {
    const w = rng.pick([0.25, 0.25, 0.5, 0.75]);
    if (i % 2 === 0) bars.push(`<rect x="${x.toFixed(2)}" y="0" width="${w}" height="12"/>`);
    x += w;
  }
  const css = `
.r { position:absolute; left:5mm; top:8mm; width:70mm; font-family:${FONTS.hei}; font-size:9pt; line-height:1.5; color:#262626; }
.c { text-align:center; }
.big { font-size:15pt; font-weight:700; letter-spacing:1pt; }
.dash { border-top:0.35mm dashed #333; margin:1.6mm 0; }
.it { white-space:nowrap; }
.it2 { display:flex; justify-content:space-between; font-family:${FONTS.mono}; padding-left:6mm; }
.kv { display:flex; justify-content:space-between; }
.tot { font-size:13pt; font-weight:700; }
`;
  const body = `<div class="r L-print">
<div class="c big">样本超市</div><div class="c">SPECIMEN MART · 测试店</div>
<div class="c" style="font-size:8pt">样本市测试路 1 号　电话 000-00000000</div>
<div class="dash"></div>
<div class="kv"><span>收银员：样本</span><span>机号：01</span></div>
<div class="kv"><span>单号：YB000000000001</span></div>
<div class="kv"><span>日期：2026-12-01 18:30:45</span></div>
<div class="dash"></div>
<div class="kv"><span>商品名称</span><span>数量×单价　金额</span></div>
<div class="dash"></div>
${rows}
<div class="dash"></div>
<div class="kv"><span>商品件数：</span><span>${items.length}</span></div>
<div class="kv"><span>原价合计：</span><span>${total.toFixed(2)}</span></div>
<div class="kv"><span>会员优惠（样本）：</span><span>-8.00</span></div>
<div class="kv tot"><span>应付金额：</span><span>${(total - 8).toFixed(2)}</span></div>
<div class="kv"><span>微信支付（样本）：</span><span>${(total - 8).toFixed(2)}</span></div>
<div class="kv"><span>找零：</span><span>0.00</span></div>
<div class="dash"></div>
<svg viewBox="0 0 ${x.toFixed(1)} 12" style="width:60mm;height:12mm;display:block;margin:2mm auto 0"><g fill="#222">${bars.join("")}</g></svg>
<div class="c" style="font-family:${FONTS.mono};font-size:8pt">YB000000000001</div>
<div class="c" style="margin-top:2mm">谢谢惠顾　欢迎再次光临</div>
<div class="c" style="font-size:8pt">本小票为扫描测试样本 SPECIMEN，不作报销凭证</div>
</div>`;
  return {
    id: "receipt",
    title: "小票 Long thermal receipt (80 × 330 mm)",
    widthMm: W,
    heightMm: H,
    dpi: 600,
    html: pageHtml({ widthMm: W, heightMm: H, dpi: 600, paper: "#f6f5f1", css, body }),
    masks: ["print"],
    paper: [246, 245, 241],
    kind: "receipt",
  };
}

/** Tablet screen (1640×2360 px) showing a PDF page; physical size 157 × 226 mm. */
export function screenDoc(): DocSpec {
  const Wpx = 1640;
  const Hpx = 2360;
  const W = (Wpx * 25.4) / 96;
  const H = (Hpx * 25.4) / 96;
  const para =
    "甲乙双方本着平等互利、诚实信用的原则，经友好协商，就甲方委托乙方提供技术服务事宜达成如下协议，以资共同遵守。乙方根据甲方的需求，为甲方提供文档扫描系统的技术咨询、软件部署、数据迁移及运行维护服务。";
  const en = "Party B shall provide technical consulting, software deployment, data migration and maintenance services for the document scanning system described in Annex 1 (SPECIMEN).";
  const ps = Array.from({ length: 11 }, (_, i) => (i % 3 === 2 ? `<p class="en">${esc(en)}</p>` : `<p>${esc(para)}</p>`)).join("");
  const css = `
.sb { position:absolute; left:0; top:0; width:${Wpx}px; height:48px; background:#111; color:#fff; font:600 26px ${FONTS.arial}; padding:9px 28px; }
.tb { position:absolute; left:0; top:48px; width:${Wpx}px; height:96px; background:#f2f2f7; border-bottom:1px solid #c7c7cc; font:500 34px ${FONTS.hei}; text-align:center; padding-top:26px; color:#111; }
.bg { position:absolute; left:0; top:144px; width:${Wpx}px; height:${Hpx - 144}px; background:#d9d9de; }
.pg { position:absolute; left:110px; top:200px; width:1420px; height:2010px; background:#fff; box-shadow:0 6px 24px rgba(0,0,0,0.25); padding:110px 120px; font-family:${FONTS.song}; font-size:31px; line-height:1.75; color:#111; }
.pg h1 { font-size:54px; text-align:center; margin:0 0 40px; }
.pg p { margin:0 0 18px; text-indent:2em; text-align:justify; }
.pg p.en { font-family:${FONTS.times}; text-indent:0; font-size:30px; line-height:1.45; }
`;
  const body = `<div class="sb">9:41<span style="float:right">100%</span></div><div class="tb">合同样本.pdf　SPECIMEN</div><div class="bg"></div>
<div class="pg L-print"><h1>技术服务合同（样本）</h1>${ps}</div>`;
  return {
    id: "screen",
    title: "屏幕翻拍 Tablet LCD showing a document (moiré)",
    widthMm: W,
    heightMm: H,
    dpi: 96,
    html: pageHtml({ widthMm: W, heightMm: H, dpi: 96, paper: "#d9d9de", css, body }),
    masks: ["print"],
    paper: [255, 255, 255],
    kind: "screen",
    // the status bar is as dark as the bezel: the page may as well start below it
    meta: { physicalMm: [157, 226], darkTop: 48 / Hpx },
  };
}
