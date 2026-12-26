/** A4/B5/invoice paper documents: contract, invoice, show-through page, ruled notes, customs forms. */
import { Rng } from "../rng.ts";
import {
  type DocSpec,
  esc,
  FONTS,
  hw,
  INK,
  jitterPath,
  ovalSeal,
  pageHtml,
  roundSeal,
  svgLayer,
  withViewBox,
} from "./common.ts";

const CONTRACT_CN: [string, string, string][] = [
  [
    "第一条　服务内容",
    "乙方根据甲方的需求，为甲方提供文档扫描系统的技术咨询、软件部署、数据迁移及运行维护服务（以下简称“本服务”）。具体服务范围以本合同附件一《服务说明书（样本）》为准，附件与本合同具有同等效力。",
    "Article 1 Scope. Party B shall provide technical consulting, software deployment, data migration and maintenance services for the document scanning system (the “Services”) as described in Annex 1.",
  ],
  [
    "第二条　服务期限",
    "本合同服务期限自 2026 年 1 月 1 日起至 2026 年 12 月 31 日止。服务期满前三十日内，双方可就续签事宜另行协商并签订书面协议。",
    "Article 2 Term. From January 1, 2026 to December 31, 2026; renewal may be agreed in writing within thirty (30) days before expiry.",
  ],
  [
    "第三条　费用及支付方式",
    "本合同总金额为人民币壹拾贰万元整（¥120,000.00，样本金额，不含任何真实交易），甲方按下表分期支付至乙方指定账户：",
    "",
  ],
];

const CONTRACT_CN2: [string, string, string][] = [
  [
    "第四条　双方权利与义务",
    "1. 甲方应按时提供必要的资料、场地及网络条件，并指定专人负责联络；2. 乙方应按照行业标准提供服务，保证交付成果不侵犯任何第三方的知识产权；3. 乙方对履约过程中知悉的甲方商业秘密负有保密义务，该义务不因本合同终止而失效。",
    "",
  ],
  [
    "第五条　违约责任",
    "任何一方违反本合同约定的，应向守约方支付合同总金额百分之五（5%）的违约金；给对方造成损失的，还应赔偿由此产生的实际损失。",
    "",
  ],
  [
    "第六条　争议解决及其他",
    "因本合同引起的争议，双方应友好协商解决；协商不成的，提交甲方所在地人民法院诉讼解决。本合同一式两份，双方各执一份，自签字盖章之日起生效。本文件为测试样本，不具有任何法律效力。",
    "THIS DOCUMENT IS A TEST SPECIMEN AND HAS NO LEGAL EFFECT.",
  ],
];

function clauses(list: [string, string, string][]): string {
  return list
    .map(
      ([h, cn, en]) => `<h3>${esc(h)}</h3><p class="cn">${esc(cn)}</p>${en ? `<p class="en">${esc(en)}</p>` : ""}`,
    )
    .join("");
}

export function contractDoc(): DocSpec {
  const rng = new Rng("doc:contract");
  const W = 210;
  const H = 297;
  const css = `
.L-print.body { position:absolute; left:24mm; top:20mm; width:162mm; font-family:${FONTS.song}; font-size:10pt; line-height:1.5; }
.body h1 { font-size:19pt; text-align:center; margin:6mm 0 0 0; letter-spacing:2pt; font-weight:700; }
.body .sub { text-align:center; font-family:${FONTS.times}; font-size:11pt; letter-spacing:1.2pt; margin:0.6mm 0 3mm; }
.body .meta { display:flex; justify-content:space-between; font-size:9pt; margin-bottom:2mm; }
.body h3 { font-family:${FONTS.hei}; font-size:10pt; font-weight:600; margin:1.6mm 0 0.3mm; }
.body p { margin:0; text-align:justify; }
.body p.cn { text-indent:2em; }
.body p.en { font-family:${FONTS.times}; font-size:8.8pt; line-height:1.28; color:#222; margin-top:0.3mm; }
.body table { border-collapse:collapse; width:100%; margin:1.2mm 0 0.6mm; font-size:9pt; }
.body td, .body th { border:0.25mm solid #222; padding:0.5mm 2mm; text-align:center; }
.body th { font-family:${FONTS.hei}; font-weight:600; background:#e9eef6; }
.body .parties { font-size:9.5pt; line-height:1.45; margin-bottom:1.5mm; }
.head { position:absolute; left:24mm; top:11mm; width:162mm; height:11mm; border-bottom:0.5mm solid #1d4e9e; }
.logo { position:absolute; left:0; top:0; width:9mm; height:9mm; border-radius:50%; background:linear-gradient(135deg,#1d4e9e,#2bb3a3); }
.logo-t { position:absolute; left:11mm; top:0.2mm; font-family:${FONTS.hei}; font-weight:700; font-size:13pt; color:#1d4e9e; }
.logo-e { position:absolute; left:11mm; top:5.6mm; font-family:${FONTS.arial}; font-size:7pt; color:#2a6a9a; letter-spacing:0.6pt; }
.spec { position:absolute; right:0; top:2mm; font-family:${FONTS.hei}; font-size:8pt; color:#8a8a8a; }
.sig { position:absolute; font-family:${FONTS.song}; font-size:10.5pt; line-height:2.1; }
.foot { position:absolute; left:24mm; width:162mm; top:286mm; text-align:center; font-family:${FONTS.song}; font-size:8.5pt; color:#444; }
`;
  const table = `<table><tr><th>期次 Instalment</th><th>付款条件 Condition</th><th>比例</th><th>金额（元）</th></tr>
<tr><td>第一期</td><td>合同签订后 10 个工作日内</td><td>30%</td><td>36,000.00</td></tr>
<tr><td>第二期</td><td>系统部署验收合格后</td><td>50%</td><td>60,000.00</td></tr>
<tr><td>第三期</td><td>服务期满且无质量争议</td><td>20%</td><td>24,000.00</td></tr></table>`;
  const body = `
<div class="head L-print"><div class="logo nomask"></div><div class="logo-t">样本科技</div><div class="logo-e">SPECIMEN TECHNOLOGY</div><div class="spec">样本 SPECIMEN · 仅供测试</div></div>
<div class="L-print body">
<h1>技术服务合同</h1><div class="sub">TECHNICAL SERVICE AGREEMENT（样本 SPECIMEN）</div>
<div class="meta"><span>合同编号：YB-2026-0001（样本）</span><span>签订地点：样本市测试区</span></div>
<div class="parties">甲方（委托方）：样本测试有限公司　Party A: Specimen Testing Co., Ltd.<br>
地址：样本省样本市测试路 1 号　联系电话：000-0000 0000<br>
乙方（服务方）：示例信息技术有限公司　Party B: Example Information Technology Co., Ltd.<br>
地址：示例省示例市演示大道 99 号　联系电话：000-0000 0001</div>
<p class="cn">甲乙双方本着平等互利、诚实信用的原则，经友好协商，就甲方委托乙方提供技术服务事宜达成如下协议，以资共同遵守。</p>
${clauses(CONTRACT_CN)}${table}${clauses(CONTRACT_CN2)}
</div>
<div class="sig L-print" style="left:24mm;top:254mm">甲方（盖章）：<br>授权代表签字：<br>日期：</div>
<div class="sig L-print" style="left:112mm;top:254mm">乙方（盖章）：<br>授权代表签字：<br>日期：</div>
${hw(rng, "样本测试", { x: 52, y: 262.5, size: 17, font: FONTS.hwSig, color: INK.blueBall, layer: "hwblue", jitter: 0.8 })}
${hw(rng, "2026.12.01", { x: 38, y: 270.2, size: 12.5, font: FONTS.hwEn, color: INK.blueBall, layer: "hwblue", jitter: 0.7 })}
${hw(rng, "示例", { x: 141, y: 262.5, size: 17, font: FONTS.hwSig, color: INK.blueBall, layer: "hwblue", jitter: 0.8 })}
${hw(rng, "2026.12.02", { x: 126, y: 270.2, size: 12.5, font: FONTS.hwEn, color: INK.blueBall, layer: "hwblue", jitter: 0.7 })}
${svgLayer("stamp", roundSeal({ cx: 62, cy: 259, r: 20, top: "样本测试有限公司", bottom: "合同专用章（样本）", rot: -8, id: "s1" }) + roundSeal({ cx: 150, cy: 260, r: 20, top: "示例信息技术有限公司", bottom: "合同专用章（样本）", rot: 11, id: "s2" }), `style="mix-blend-mode:multiply"`)}
<div class="foot L-print">第 1 页 / 共 1 页　　样本 SPECIMEN — 仅供扫描测试 For scan testing only</div>`;
  return {
    id: "contract",
    title: "合同 Contract (A4, CN+EN, seals, signatures)",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#ffffff", css, body }), W, H),
    masks: ["print", "stamp", "hwblue"],
    paper: [255, 255, 255],
    kind: "paper",
  };
}

export function invoiceDoc(): DocSpec {
  const rng = new Rng("doc:invoice");
  const W = 240;
  const H = 140;
  const brown = "#9c4a2e";
  const pw: string[] = [];
  const chars = "0123456789+-*/<>";
  for (let i = 0; i < 4; i++) {
    let s = "";
    for (let k = 0; k < 28; k++) s += chars[Math.floor(rng.next() * chars.length)];
    pw.push(s);
  }
  const qr: string[] = [];
  for (let y = 0; y < 25; y++)
    for (let x = 0; x < 25; x++) {
      const finder = (x < 7 && y < 7) || (x > 17 && y < 7) || (x < 7 && y > 17);
      const on = finder ? (x % 6 === 0 || y % 6 === 0 || (x % 6 >= 2 && x % 6 <= 4 && y % 6 >= 2 && y % 6 <= 4) ? 1 : 0) : rng.next() < 0.5 ? 1 : 0;
      if (on) qr.push(`<rect x="${(x * 0.8).toFixed(1)}" y="${(y * 0.8).toFixed(1)}" width="0.82" height="0.82"/>`);
    }
  const css = `
.inv { position:absolute; inset:0; font-family:${FONTS.song}; color:${brown}; }
.title { position:absolute; left:0; right:0; top:6mm; text-align:center; font-size:19pt; font-weight:700; letter-spacing:3pt; }
.title-u { position:absolute; left:84mm; width:72mm; top:15.6mm; border-top:0.35mm solid ${brown}; border-bottom:0.35mm solid ${brown}; height:1.2mm; }
.spec { position:absolute; left:0; right:0; top:18.6mm; text-align:center; font-size:8pt; letter-spacing:1pt; }
.lab { position:absolute; font-size:7.6pt; white-space:nowrap; }
.dat { position:absolute; font-family:${FONTS.hei}; font-size:8.6pt; color:#111; white-space:nowrap; }
.mono { font-family:${FONTS.mono}; }
.frame { position:absolute; left:10mm; top:28mm; width:220mm; height:92mm; border:0.45mm solid ${brown}; }
.hl { position:absolute; left:0; right:0; border-top:0.3mm solid ${brown}; }
.vl { position:absolute; top:0; bottom:0; border-left:0.3mm solid ${brown}; }
`;
  const items = [
    ["*信息技术服务*扫描系统运维（样本）", "YB-01", "项", "1", "60000.00", "60000.00", "6%", "3600.00"],
    ["*软件*文档识别模块授权（样本）", "OCR-2", "套", "2", "15000.00", "30000.00", "13%", "3900.00"],
    ["*纸制品*测试用复印纸（样本）", "A4-80g", "箱", "12", "180.00", "2160.00", "13%", "280.80"],
  ];
  const colX = [3, 74, 99, 113, 126, 148, 174, 190];
  let rows = "";
  items.forEach((r, i) => {
    r.forEach((c, k) => {
      rows += `<div class="dat ${k > 2 ? "mono" : ""}" style="left:${colX[k] + 1}mm;top:${29.6 + i * 5.6}mm;font-size:${k === 0 ? 8 : 8.4}pt">${esc(c)}</div>`;
    });
  });
  const headers = ["货物或应税劳务、服务名称", "规格型号", "单位", "数　量", "单　价", "金　额", "税率", "税　额"];
  const heads = headers.map((h, k) => `<div class="lab" style="left:${colX[k] + 1}mm;top:23.6mm">${h}</div>`).join("");
  const vls = colX
    .slice(1)
    .map((x) => `<div class="vl" style="left:${x}mm;top:22mm;bottom:auto;height:42mm"></div>`)
    .join("");
  const body = `
<div class="inv L-print">
<svg class="abs" style="left:12mm;top:5mm;width:20mm;height:20mm" viewBox="0 0 20 20"><g fill="#111">${qr.join("")}</g></svg>
<div class="title">增值税普通发票（样本）</div><div class="title-u"></div>
<div class="spec">SPECIMEN · 仅供扫描测试 · 不可报销</div>
<div class="lab" style="left:170mm;top:7mm">发票代码：</div><div class="dat mono" style="left:184mm;top:6.8mm">999000000000</div>
<div class="lab" style="left:170mm;top:11.5mm">发票号码：</div><div class="dat mono" style="left:184mm;top:11.3mm">00000001</div>
<div class="lab" style="left:170mm;top:16mm">开票日期：</div><div class="dat" style="left:184mm;top:15.8mm">2026年12月01日</div>
<div class="lab" style="left:170mm;top:20.5mm">校 验 码：</div><div class="dat mono" style="left:184mm;top:20.4mm;font-size:7.4pt">99999 99999 99999 99999</div>
<div class="frame">
 <div class="hl" style="top:22mm"></div><div class="hl" style="top:28mm"></div><div class="hl" style="top:58mm"></div><div class="hl" style="top:64mm"></div><div class="hl" style="top:70mm"></div>
 <div class="vl" style="left:8mm;height:22mm;bottom:auto"></div><div class="vl" style="left:126mm;height:22mm;bottom:auto"></div><div class="vl" style="left:134mm;height:22mm;bottom:auto"></div>
 <div class="vl" style="left:8mm;top:70mm"></div><div class="vl" style="left:126mm;top:70mm"></div><div class="vl" style="left:134mm;top:70mm"></div>
 ${vls}
 <div class="lab" style="left:1.6mm;top:2mm;width:5mm;white-space:normal;line-height:1.25;font-size:8pt">购<br>买<br>方</div>
 <div class="lab" style="left:10mm;top:1.5mm">名　　　　称：</div><div class="dat" style="left:32mm;top:1.3mm">样本测试有限公司（样本）</div>
 <div class="lab" style="left:10mm;top:6.5mm">纳税人识别号：</div><div class="dat mono" style="left:32mm;top:6.3mm">99999900000000000X</div>
 <div class="lab" style="left:10mm;top:11.5mm">地 址、电 话：</div><div class="dat" style="left:32mm;top:11.3mm">样本市测试路1号 000-00000000</div>
 <div class="lab" style="left:10mm;top:16.5mm">开户行及账号：</div><div class="dat" style="left:32mm;top:16.3mm">样本银行测试支行 6200 0000 0000 0000</div>
 <div class="lab" style="left:127.6mm;top:2mm;width:5mm;white-space:normal;line-height:1.25;font-size:8pt">密<br>码<br>区</div>
 ${pw.map((s, i) => `<div class="dat mono" style="left:136mm;top:${1.6 + i * 5}mm;font-size:8.6pt;letter-spacing:0.35pt">${esc(s)}</div>`).join("")}
 ${heads}${rows}
 <div class="lab" style="left:20mm;top:59.4mm">合　　　计</div><div class="dat mono" style="left:149mm;top:59.2mm">¥92160.00</div><div class="dat mono" style="left:191mm;top:59.2mm">¥7780.80</div>
 <div class="lab" style="left:3mm;top:65.4mm">价税合计（大写）</div><div class="dat" style="left:32mm;top:65.2mm">ⓧ 玖万玖仟玖佰肆拾元捌角整</div>
 <div class="lab" style="left:150mm;top:65.4mm">（小写）</div><div class="dat mono" style="left:164mm;top:65.2mm">¥99940.80</div>
 <div class="lab" style="left:1.6mm;top:72mm;width:5mm;white-space:normal;line-height:1.25;font-size:8pt">销<br>售<br>方</div>
 <div class="lab" style="left:10mm;top:71.5mm">名　　　　称：</div><div class="dat" style="left:32mm;top:71.3mm">示例信息技术有限公司（样本）</div>
 <div class="lab" style="left:10mm;top:76.5mm">纳税人识别号：</div><div class="dat mono" style="left:32mm;top:76.3mm">88888800000000000Y</div>
 <div class="lab" style="left:10mm;top:81.5mm">地 址、电 话：</div><div class="dat" style="left:32mm;top:81.3mm">示例市演示大道99号 000-00000001</div>
 <div class="lab" style="left:10mm;top:86.5mm">开户行及账号：</div><div class="dat" style="left:32mm;top:86.3mm">示例银行演示支行 6200 0000 0000 0001</div>
 <div class="lab" style="left:127.6mm;top:72mm;width:5mm;white-space:normal;line-height:1.25;font-size:8pt">备<br><br>注</div>
 <div class="dat" style="left:137mm;top:73mm;font-size:8pt">项目编号：YB-2026-0001（样本）</div>
</div>
<div class="lab" style="left:12mm;top:123mm">收款人：<span style="color:#111">样本</span></div>
<div class="lab" style="left:62mm;top:123mm">复核：<span style="color:#111">测试</span></div>
<div class="lab" style="left:110mm;top:123mm">开票人：<span style="color:#111">样本</span></div>
<div class="lab" style="left:160mm;top:123mm">销售方：（章）</div>
</div>
${svgLayer("stamp", ovalSeal({ cx: 192, cy: 118, rx: 20, ry: 13.5, top: "示例信息技术有限公司", mid: "888888000000000000", bottom: "发票专用章", id: "o1", rot: -4 }) + roundSeal({ cx: 168, cy: 104, r: 16, top: "示例信息技术有限公司", bottom: "财务专用章（样本）", rot: 14, id: "r1" }), `style="mix-blend-mode:multiply"`)}
${hw(rng, "已核对", { x: 150, y: 108, size: 11, font: FONTS.hwCn, color: INK.blueBall, layer: "hwblue", jitter: 0.8 })}`;
  return {
    id: "invoice",
    title: "发票 Invoice (240×140 mm, brown form, 2 red seals, dense small print)",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#fdfcf8", css, body }), W, H),
    masks: ["print", "stamp", "hwblue"],
    paper: [253, 252, 248],
    kind: "paper",
  };
}

const ARTICLE_EN = `Document scanning on a phone looks simple: point the camera, press the shutter, and expect a clean page. In practice the photograph contains a perspective-distorted page, uneven light, a colour cast from the lamp, shadows from the hand holding the phone, and sensor noise. A good scanner app must undo all of this before the page is filed, printed, or sent. The steps are well known: find the four corners of the page, map them to a rectangle, estimate the paper colour everywhere on the page, divide it out, and finally choose a rendering that keeps text crisp and stamps red.`;
const ARTICLE_CN = `手机扫描看似简单：对准文件、按下快门，就希望得到一张干净的页面。但实际拍到的照片里，纸张存在透视变形，光照不均，台灯带来色偏，手和手机投下阴影，还有传感器噪声。好的扫描应用必须在存档、打印或发送之前把这些问题全部消除：找到页面四角，把它映射为矩形，估计页面每一处的纸张颜色并除去，最后选择一种既能保持文字清晰、又能保留红色印章的输出方式。`;
const BACK_CN = `背面文字（样本）：薄纸透印测试。本页背面印有另一篇文章，在强光下会从纸张背面透出，形成浅灰色的镜像文字。扫描应用应当在不损伤正面文字的前提下去除这些透印痕迹，使页面背景恢复为干净的白色。`;
const BACK_EN = `Back side (specimen): show-through test. Thin paper lets the text printed on the reverse side shine through as faint mirrored grey letters, especially under strong light. A scanner should remove this ghost text without damaging the front side, leaving a clean white background.`;

export function showThroughDoc(): DocSpec {
  const W = 210;
  const H = 297;
  const para = (n: number) =>
    Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `<p class="cn">${esc(ARTICLE_CN)}</p>` : `<p class="en">${esc(ARTICLE_EN)}</p>`)).join("");
  const back = (n: number) =>
    Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `<p class="cn">${esc(BACK_CN)}</p>` : `<p class="en">${esc(BACK_EN)}</p>`)).join("");
  const css = `
.front { position:absolute; left:25mm; top:25mm; width:160mm; font-family:${FONTS.song}; font-size:10.5pt; line-height:1.7; }
.front h2, .backside h2 { font-family:${FONTS.hei}; font-size:15pt; margin:0 0 4mm; }
.front p, .backside p { margin:0 0 3mm; text-align:justify; }
.front p.cn, .backside p.cn { text-indent:2em; }
.front p.en, .backside p.en { font-family:${FONTS.times}; font-size:10.5pt; line-height:1.45; }
.backside { position:absolute; left:22mm; top:30mm; width:166mm; font-family:${FONTS.hei}; font-size:11pt; line-height:1.75; color:#c4c4c4; transform:scaleX(-1); filter:blur(0.2mm); }
`;
  const body = `
<div class="backside L-back"><h2>第十二章　透印与薄纸（背面）</h2>${back(9)}</div>
<div class="front L-print"><h2>第十一章　从照片到扫描件（样本 SPECIMEN）</h2>${para(9)}
<p class="en" style="text-align:center;color:#555">— 样本页 · specimen page · 11 —</p></div>`;
  return {
    id: "showthrough",
    title: "薄纸透印 Thin paper with mirrored show-through (~15%)",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#ffffff", css, body }),
    masks: ["print", "back"],
    targetClass: "target",
    paper: [255, 255, 255],
    kind: "paper",
  };
}

export function notesDoc(): DocSpec {
  const rng = new Rng("doc:notes");
  const W = 176;
  const H = 250;
  const lines: string[] = [];
  for (let y = 24; y < H - 8; y += 8) lines.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#9fc2e6" stroke-width="0.28"/>`);
  lines.push(`<line x1="24" y1="0" x2="24" y2="${H}" stroke="#e7a3a8" stroke-width="0.35"/>`);
  const content: [string, string, number, number, string?][] = [
    ["第五讲　傅里叶变换（样本笔记）", "hwblack", 27, 18.2],
    ["2026.11.20 周五 SPECIMEN", "hwblue", 102, 10.4],
    ["1. 定义：F(ω) = ∫ f(t)·e^(−iωt) dt", "hwblue", 27, 26.2],
    ["   逆变换 f(t) = 1/2π ∫ F(ω)·e^(iωt) dω", "hwblue", 27, 34.2],
    ["2. 性质：线性、时移、频移、卷积定理", "hwblack", 27, 42.2],
    ["   f * g  ⟷  F·G   (very important!)", "hwblue", 27, 50.2],
    ["3. Parseval: ∫|f|² dt = 1/2π ∫|F|² dω", "hwblue", 27, 58.2],
    ["例：矩形脉冲 → sinc 函数，带宽与脉宽成反比", "hwblack", 27, 66.2],
    ["   rect(t/τ) ⟷ τ·sinc(ωτ/2)", "hwblue", 27, 74.2],
    ["4. 采样定理：fs > 2·fmax，否则会混叠 aliasing", "hwblue", 27, 82.2],
    ["   → 摩尔纹 moiré 就是空间混叠的结果！", "hwblack", 27, 90.2],
    ["5. 离散：DFT / FFT  O(N log N)", "hwblue", 27, 98.2],
    ["   N = 2^k 时用基 2 算法最方便", "hwblue", 27, 106.2],
    ["作业：习题 5.3, 5.7, 5.12（下周三交）", "hwblack", 27, 114.2],
    ["Q: 为什么窗函数能减少频谱泄漏？", "hwblue", 27, 130.2],
    ["A: 截断 = 乘矩形窗 → 卷积 sinc，旁瓣大", "hwblue", 27, 138.2],
    ["   Hann 窗旁瓣低，主瓣变宽（分辨率↓）", "hwblue", 27, 146.2],
    ["复习：拉普拉斯变换 s = σ + iω", "hwblack", 27, 162.2],
    ["   稳定 ⟺ 极点都在左半平面", "hwblue", 27, 170.2],
    ["考试范围：第 1–6 讲  12 月 28 日", "hwblack", 27, 186.2],
  ];
  const hwHtml = content
    .map(([t, layer, x, y]) =>
      hw(rng, t, {
        x,
        y: y - 0.2,
        size: 13.5,
        font: layer === "hwblack" ? FONTS.hwCn2 : FONTS.hwCn,
        color: layer === "hwblack" ? INK.black : INK.blueBall,
        layer,
        jitter: 0.9,
      }),
    )
    .join("");
  const css = `.hw { line-height: 1; }`;
  const body = `${svgLayer("ruled", lines.join(""))}${hwHtml}
${svgLayer("hwblue", `<path d="${jitterPath(rng, [[30, 79.5], [60, 79.2], [95, 79.6]], 0.2)}" fill="none" stroke="${INK.blueBall}" stroke-width="0.35"/><path d="${jitterPath(rng, [[110, 124], [150, 122], [158, 126]], 0.2)}" fill="none" stroke="${INK.blueBall}" stroke-width="0.4"/>`)}`;
  return {
    id: "notes",
    title: "笔记 Handwritten notes on ruled B5 paper",
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper: "#fbfaf5", css, body }), W, H),
    masks: ["ruled", "hwblue", "hwblack"],
    paper: [251, 250, 245],
    kind: "paper",
  };
}

/** 报关单-style multi-part carbon form on coloured paper (all data fake, marked 样本). */
export function customsDoc(color: "pink" | "yellow"): DocSpec {
  const rng = new Rng("doc:customs:" + color);
  const W = 210;
  const H = 297;
  const paper = color === "pink" ? "#f6d6dc" : "#f4eaa6";
  const paperRgb: [number, number, number] = color === "pink" ? [246, 214, 220] : [244, 234, 166];
  const grid = "#2a2a2a";
  const carbon = "#454aa8";
  const rows: { y: number; h: number; cells: [number, string, string][] }[] = [
    { y: 34, h: 9, cells: [[12, "境内发货人", "样本测试有限公司 9999999999"], [80, "出境关别", "样本关 9999"], [118, "出口日期", "20261201"], [150, "申报日期", "20261130"], [176, "备案号", "—"]] },
    { y: 43, h: 9, cells: [[12, "境外收货人", "SPECIMEN TRADING LTD."], [80, "运输方式", "水路运输"], [118, "运输工具名称及航次号", "YANGBEN 001E"], [176, "提运单号", "YB0000001"]] },
    { y: 52, h: 9, cells: [[12, "生产销售单位", "样本测试有限公司"], [80, "监管方式", "一般贸易"], [118, "征免性质", "一般征税"], [150, "许可证号", "—"]] },
    { y: 61, h: 9, cells: [[12, "合同协议号", "YB-2026-0001"], [60, "贸易国（地区）", "样本国"], [100, "运抵国（地区）", "样本国"], [140, "指运港", "样本港"], [176, "离境口岸", "测试口岸"]] },
    { y: 70, h: 9, cells: [[12, "包装种类", "纸制箱"], [44, "件数", "120"], [64, "毛重（千克）", "2,460"], [94, "净重（千克）", "2,280"], [124, "成交方式", "FOB"], [146, "运费", "—"], [164, "保费", "—"], [182, "杂费", "—"]] },
    { y: 79, h: 11, cells: [[12, "随附单证及编号", "随附单证 1：样本发票 YB-INV-0001；随附单证 2：样本装箱单 YB-PL-0001"]] },
    { y: 90, h: 11, cells: [[12, "标记唛码及备注", "N/M　备注：本报关单为扫描测试样本 SPECIMEN，不具有任何效力"]] },
  ];
  let cells = "";
  for (const r of rows) {
    cells += `<div class="hl" style="top:${r.y}mm"></div>`;
    r.cells.forEach(([x, lab, val], k) => {
      if (k > 0) cells += `<div class="vl" style="left:${x}mm;top:${r.y}mm;height:${r.h}mm"></div>`;
      cells += `<div class="lab" style="left:${x + 0.8}mm;top:${r.y + 0.5}mm">${esc(lab)}</div>`;
      cells += `<div class="car L-carbon" style="left:${x + 1.2 + rng.range(-0.3, 0.3)}mm;top:${r.y + 4.1 + rng.range(-0.25, 0.25)}mm">${esc(val)}</div>`;
    });
  }
  const tableTop = 101;
  const cols: [number, string][] = [
    [12, "项号"],
    [22, "商品编号"],
    [44, "商品名称及规格型号"],
    [92, "数量及单位"],
    [116, "单价/总价/币制"],
    [146, "原产国（地区）"],
    [166, "最终目的国（地区）"],
    [186, "征免"],
  ];
  cells += `<div class="hl" style="top:${tableTop}mm"></div><div class="hl" style="top:${tableTop + 7}mm"></div>`;
  cols.forEach(([x, lab], k) => {
    if (k > 0) cells += `<div class="vl" style="left:${x}mm;top:${tableTop}mm;height:92mm"></div>`;
    cells += `<div class="lab" style="left:${x + 0.8}mm;top:${tableTop + 2}mm">${esc(lab)}</div>`;
  });
  const goods = [
    ["1", "4802569000", "复印纸 A4 80g/m² 500张/包", "1,200 包", "2.40 / 2,880.00 / USD", "中国", "样本国", "照章"],
    ["2", "8471607200", "扫描仪 文档型 样本型号 YB-01", "40 台", "85.00 / 3,400.00 / USD", "中国", "样本国", "照章"],
    ["3", "4820100000", "笔记本 B5 80页 样本", "3,000 本", "0.35 / 1,050.00 / USD", "中国", "样本国", "照章"],
    ["4", "9608100000", "圆珠笔 蓝色 0.7mm 样本", "6,000 支", "0.08 / 480.00 / USD", "中国", "样本国", "照章"],
  ];
  goods.forEach((g, i) => {
    const y = tableTop + 9 + i * 13;
    g.forEach((v, k) => {
      cells += `<div class="car L-carbon" style="left:${cols[k][0] + 1.2 + rng.range(-0.4, 0.4)}mm;top:${y + rng.range(-0.3, 0.3)}mm;width:${(k + 1 < cols.length ? cols[k + 1][0] : 198) - cols[k][0] - 1.5}mm;white-space:normal;font-size:7.6pt;line-height:1.35">${esc(v)}</div>`;
    });
    cells += `<div class="hl" style="top:${y + 11}mm;opacity:0.5"></div>`;
  });
  const fine = `兹申明以上内容承担如实申报、依法纳税之法律责任。本栏仅供测试，样本 SPECIMEN。报关人员（签字）　　申报单位（签章）　　海关批注及签章（样本）。第二联：海关留存联　Part 2 of 4 — specimen carbon copy for scan testing; contents are fictitious.`;
  const css = `
.frm { position:absolute; inset:0; font-family:${FONTS.hei}; color:${grid}; }
.ttl { position:absolute; left:0; right:0; top:14mm; text-align:center; font-family:${FONTS.song}; font-size:16pt; font-weight:700; letter-spacing:2pt; }
.sub { position:absolute; left:12mm; top:24mm; font-size:7.6pt; }
.box { position:absolute; left:12mm; top:34mm; width:186mm; height:194mm; border:0.4mm solid ${grid}; }
.hl { position:absolute; left:12mm; width:186mm; border-top:0.22mm solid ${grid}; }
.vl { position:absolute; border-left:0.22mm solid ${grid}; }
.lab { position:absolute; font-size:6.2pt; white-space:nowrap; color:${grid}; }
.car { position:absolute; font-family:${FONTS.song}; font-size:8.6pt; color:${carbon}; white-space:nowrap; filter:url(#carbonTex); opacity:0.82; transform:skewX(-2deg); }
.fine { position:absolute; left:12mm; top:230mm; width:186mm; font-size:6pt; line-height:1.45; color:${grid}; }
.side { position:absolute; left:201mm; top:60mm; writing-mode:vertical-rl; font-size:7pt; letter-spacing:2pt; }
`;
  const body = `
<div class="frm L-print">
<div class="ttl">出口货物报关单（样本）</div>
<div class="sub">预录入编号：YB0000000000000001　　海关编号：YB9999000000000001（样本 SPECIMEN）　　页码/页数：1/1</div>
<div class="box"></div>${cells.replace(/class="car L-carbon"/g, 'class="car L-carbon NOPRINT"')}
<div class="fine">${esc(fine)}<br>${esc(fine)}</div>
<div class="side">第二联　海关留存联（样本）</div>
<div class="lab" style="left:12mm;top:250mm;font-size:7pt">报关人员：</div><div class="lab" style="left:80mm;top:250mm;font-size:7pt">申报单位（签章）：</div>
<div class="lab" style="left:140mm;top:250mm;font-size:7pt">海关批注及签章：</div>
</div>
${hw(rng, "样本 测试", { x: 30, y: 247.5, size: 13, font: FONTS.hwSig, color: carbon, layer: "carbon", jitter: 0.8, filter: "carbonTex" })}
${svgLayer("stamp", roundSeal({ cx: 165, cy: 262, r: 17, top: "样本海关 · 验讫", bottom: "SPECIMEN 样本", rot: -12, id: "c1", opacity: 0.85 }), `style="mix-blend-mode:multiply"`)}`;
  // carbon divs sit inside the print container for layout; move them to their own layer in masks
  const fixed = body.replace(/class="car L-carbon NOPRINT"/g, 'class="car L-carbon nomask-print"');
  const extraCss = css + `html.mask.m-print .nomask-print { visibility: hidden !important; }`;
  return {
    id: color === "pink" ? "customs" : "customs-yellow",
    title: `报关单 Customs carbon form on ${color} paper (faint carbon text, red stamp, 6 pt print)`,
    widthMm: W,
    heightMm: H,
    dpi: 300,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 300, paper, css: extraCss, body: fixed }), W, H),
    masks: ["print", "carbon", "stamp"],
    paper: paperRgb,
    kind: "paper",
  };
}
