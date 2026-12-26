/**
 * ID-1 card (front/back) and TD3 passport data page. Clearly fake specimens: every field says
 * 样本 / SPECIMEN, numbers use impossible region codes (999999…), the issuing state is the ICAO
 * example state "UTO" (Utopia). No real emblem or official artwork is reproduced.
 */
import { Rng } from "../rng.ts";
import { type DocSpec, esc, FONTS, guilloche, mrzCheck, pageHtml, svgLayer, withViewBox } from "./common.ts";

const CARD_W = 85.6;
const CARD_H = 53.98;

/** A stylized (cartoon) portrait in natural skin tones — real ID photos are colour photos. */
function silhouette(x: number, y: number, w: number, h: number, bg: string): string {
  return `<svg class="abs L-photo" style="left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm" viewBox="0 0 100 125">
<defs><radialGradient id="skin" cx="45%" cy="40%" r="62%"><stop offset="0" stop-color="#efc7a3"/><stop offset="1" stop-color="#cf9b77"/></radialGradient></defs>
<rect x="0" y="0" width="100" height="125" fill="${bg}"/>
<path d="M8,125 C10,98 28,86 50,86 C72,86 90,98 92,125 Z" fill="#2f3440"/>
<path d="M41,64 L59,64 L60,90 L50,96 L40,90 Z" fill="#d6a582"/>
<ellipse cx="29.5" cy="52" rx="3" ry="6" fill="#d9a785"/>
<ellipse cx="70.5" cy="52" rx="3" ry="6" fill="#d9a785"/>
<ellipse cx="50" cy="50" rx="20" ry="25" fill="url(#skin)"/>
<path d="M29,47 C27,23 40,17 51,17 C63,17 74,24 71,47 C68,34 61,28 50,28 C40,28 32,34 29,47 Z" fill="#1f1b19"/>
<path d="M37,44 Q42,41.5 47,44 M53,44 Q58,41.5 63,44" stroke="#2a2220" stroke-width="1.3" fill="none"/>
<ellipse cx="42" cy="50" rx="2.4" ry="1.5" fill="#241d1a"/>
<ellipse cx="58" cy="50" rx="2.4" ry="1.5" fill="#241d1a"/>
<path d="M50,52 L47.6,61 Q50,62.5 52.4,61" stroke="#b07f62" fill="none" stroke-width="1"/>
<path d="M43.5,67.5 Q50,71 56.5,67.5" stroke="#a6524c" fill="none" stroke-width="1.6"/>
<text x="50" y="118" text-anchor="middle" font-family="${FONTS.arial}" font-size="9" fill="#f4f4f4" letter-spacing="1">SPECIMEN</text>
</svg>`;
}

export function idCardFront(): DocSpec {
  const rng = new Rng("doc:id-front");
  const css = `
.lab { position:absolute; font-family:${FONTS.hei}; font-size:6.6pt; color:#2d5d8a; white-space:nowrap; letter-spacing:0.6pt; }
.val { position:absolute; font-family:${FONTS.hei}; font-size:8.8pt; color:#101010; white-space:nowrap; }
.num { position:absolute; font-family:${FONTS.ocrb}; font-size:11pt; color:#101010; letter-spacing:1.2pt; white-space:nowrap; }
.spec { position:absolute; font-family:${FONTS.hei}; font-weight:700; color:#d8343b; white-space:nowrap; }
`;
  const bg = guilloche(rng, CARD_W, CARD_H, ["#9cc3d9", "#b9d6c2", "#d9c9a8", "#a9bfe0"], 70, 0.07);
  const rosette = Array.from({ length: 36 }, (_, i) => {
    const a = (i * Math.PI) / 18;
    return `<ellipse cx="${(58 + 9 * Math.cos(a)).toFixed(2)}" cy="${(24 + 9 * Math.sin(a)).toFixed(2)}" rx="9" ry="3.5" transform="rotate(${(i * 10).toFixed(0)} ${(58 + 9 * Math.cos(a)).toFixed(2)} ${(24 + 9 * Math.sin(a)).toFixed(2)})" fill="none" stroke="#c9dbe6" stroke-width="0.08"/>`;
  }).join("");
  const body = `
${svgLayer("card", `<defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#eef5f7"/><stop offset="0.55" stop-color="#f6f3ea"/><stop offset="1" stop-color="#e8f0f6"/></linearGradient></defs><rect width="${CARD_W}" height="${CARD_H}" fill="url(#g1)"/>${bg}${rosette}`)}
<div class="L-print">
<div class="lab" style="left:5mm;top:6mm">姓　名</div><div class="val" style="left:15mm;top:5.4mm;font-size:10pt">样　本</div>
<div class="lab" style="left:5mm;top:12mm">性　别</div><div class="val" style="left:15mm;top:11.4mm">男</div>
<div class="lab" style="left:24mm;top:12mm">民　族</div><div class="val" style="left:34mm;top:11.4mm">汉</div>
<div class="lab" style="left:5mm;top:18mm">出　生</div><div class="val" style="left:15mm;top:17.4mm">2000　年　1　月　1　日</div>
<div class="lab" style="left:5mm;top:24mm">住　址</div><div class="val" style="left:15mm;top:23.4mm;line-height:1.45">样本省样本市测试区<br>演示路 1 号 9 栋 101 室</div>
<div class="lab" style="left:5mm;top:44.4mm">公民身份号码</div><div class="num" style="left:23mm;top:43.2mm">999999200001010000</div>
</div>
${silhouette(58, 6.5, 23, 28.5, "#e6eaee")}
<div class="spec L-stamp" style="left:36mm;top:33mm;font-size:9pt;transform:rotate(-12deg);opacity:0.9">样本 SPECIMEN</div>`;
  return {
    id: "idcard-front",
    title: "身份证样本 人像面 ID-1 card front (fake specimen)",
    widthMm: CARD_W,
    heightMm: CARD_H,
    dpi: 600,
    html: withViewBox(pageHtml({ widthMm: CARD_W, heightMm: CARD_H, dpi: 600, paper: "#eef3f3", css, body, radiusMm: 3.18 }), CARD_W, CARD_H),
    masks: ["print", "photo", "stamp"],
    transparent: true,
    paper: [238, 243, 243],
    kind: "card",
  };
}

export function idCardBack(): DocSpec {
  const rng = new Rng("doc:id-back");
  const css = `
.big { position:absolute; left:28mm; top:10mm; font-family:${FONTS.song}; font-weight:700; font-size:14pt; color:#1b1b1b; letter-spacing:3pt; white-space:nowrap; }
.big2 { position:absolute; left:28mm; top:19mm; font-family:${FONTS.hei}; font-size:7.4pt; color:#333; letter-spacing:1.4pt; white-space:nowrap; }
.lab { position:absolute; font-family:${FONTS.hei}; font-size:6.6pt; color:#2d5d8a; white-space:nowrap; letter-spacing:0.6pt; }
.val { position:absolute; font-family:${FONTS.hei}; font-size:8.6pt; color:#101010; white-space:nowrap; }
`;
  const bg = guilloche(rng, CARD_W, CARD_H, ["#c9b48f", "#a9c7d8", "#cfc0d8"], 64, 0.07);
  // Abstract placeholder medallion (NOT a real emblem): concentric rings + the word 样本.
  const medal = `<g transform="translate(14 17)"><circle r="9.5" fill="#f3e2c0" stroke="#c9a65c" stroke-width="0.5"/>
<circle r="7.2" fill="none" stroke="#c9a65c" stroke-width="0.25" stroke-dasharray="0.6 0.5"/>
<text y="1.9" text-anchor="middle" font-family="${FONTS.song}" font-weight="700" font-size="5.2" fill="#b8323a">样本</text></g>`;
  const body = `
${svgLayer("card", `<defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="0.6"><stop offset="0" stop-color="#f5efe2"/><stop offset="1" stop-color="#e9f1f5"/></linearGradient></defs><rect width="${CARD_W}" height="${CARD_H}" fill="url(#g2)"/>${bg}`)}
${svgLayer("photo", medal)}
<div class="L-print">
<div class="big">居民身份证（样本）</div>
<div class="big2">RESIDENT ID CARD · SPECIMEN</div>
<div class="lab" style="left:20mm;top:37mm">签发机关</div><div class="val" style="left:34mm;top:36.4mm">样本市测试分局（样本）</div>
<div class="lab" style="left:20mm;top:44mm">有效期限</div><div class="val" style="left:34mm;top:43.4mm">2020.01.01-2040.01.01</div>
</div>`;
  return {
    id: "idcard-back",
    title: "身份证样本 国徽面(占位) ID-1 card back (fake specimen)",
    widthMm: CARD_W,
    heightMm: CARD_H,
    dpi: 600,
    html: withViewBox(pageHtml({ widthMm: CARD_W, heightMm: CARD_H, dpi: 600, paper: "#f3efe5", css, body, radiusMm: 3.18 }), CARD_W, CARD_H),
    masks: ["print", "photo"],
    transparent: true,
    paper: [243, 239, 229],
    kind: "card",
  };
}

/** TD3 MRZ with valid check digits for fake data. */
export function passportMrz(): [string, string] {
  const pad = (s: string, n: number) => (s + "<".repeat(n)).slice(0, n);
  const l1 = pad("P<UTOYANGBEN<<CESHI<SPECIMEN", 44);
  const num = "E00000000";
  const nat = "UTO";
  const dob = "000101";
  const sex = "F";
  const exp = "360101";
  const pers = pad("SPECIMEN", 14);
  const c1 = mrzCheck(num);
  const c2 = mrzCheck(dob);
  const c3 = mrzCheck(exp);
  const c4 = mrzCheck(pers);
  const composite = num + c1 + dob + c2 + exp + c3 + pers + c4;
  const l2 = num + c1 + nat + dob + c2 + sex + exp + c3 + pers + c4 + mrzCheck(composite);
  return [l1, l2];
}

export function passportDoc(): DocSpec {
  const rng = new Rng("doc:passport");
  const W = 125;
  const H = 88;
  const [l1, l2] = passportMrz();
  const css = `
.lab { position:absolute; font-family:${FONTS.arial}; font-size:5.2pt; color:#3c4f7a; white-space:nowrap; }
.val { position:absolute; font-family:${FONTS.arial}; font-size:8.4pt; color:#111; white-space:nowrap; font-weight:500; }
.hd { position:absolute; left:6mm; top:4mm; font-family:${FONTS.hei}; font-size:9pt; color:#3c4f7a; letter-spacing:1pt; white-space:nowrap; }
.mrz { position:absolute; left:4.5mm; top:68.8mm; font-family:${FONTS.ocrb}; font-size:10.4pt; letter-spacing:0.95pt; color:#111; line-height:1.38; white-space:pre; }
.mrzband { position:absolute; left:0; top:66mm; width:${W}mm; height:22mm; background:#fbfbf8; }
`;
  const bg = guilloche(rng, W, H, ["#e3b7c6", "#b9d3c4", "#c6c1e3"], 80, 0.09);
  const f = (lab: string, val: string, x: number, y: number) =>
    `<div class="lab" style="left:${x}mm;top:${y}mm">${esc(lab)}</div><div class="val" style="left:${x}mm;top:${y + 2.3}mm">${esc(val)}</div>`;
  const body = `
${svgLayer("card", `<rect width="${W}" height="${H}" fill="#f7eef1"/>${bg}`)}
<div class="mrzband L-card"></div>
<div class="L-print">
<div class="hd">护照 PASSPORT · 样本 SPECIMEN · UTOPIA (ICAO TEST STATE)</div>
${f("类型 / Type", "P", 40, 10)}${f("国家码 / Code", "UTO", 58, 10)}${f("护照号 / Passport No.", "E00000000", 82, 10)}
${f("姓 / Surname", "样本 YANGBEN", 40, 17)}
${f("名 / Given names", "测试 CESHI SPECIMEN", 40, 24)}
${f("性别 / Sex", "F", 40, 31)}${f("出生日期 / Date of birth", "01 JAN 2000", 58, 31)}
${f("出生地点 / Place of birth", "样本市 SPECIMEN CITY", 40, 38)}
${f("签发日期 / Date of issue", "01 JAN 2026", 40, 45)}${f("有效期至 / Date of expiry", "01 JAN 2036", 82, 45)}
${f("签发机关 / Authority", "样本签发机关 SPECIMEN AUTHORITY", 40, 52)}
${f("持照人签名 / Holder's signature", "", 82, 52)}
</div>
${silhouette(6, 11, 29, 37, "#e9edf0")}
<div class="mrz L-mrz">${esc(l1)}\n${esc(l2)}</div>`;
  return {
    id: "passport",
    title: "护照资料页样本 TD3 passport data page (fake, ICAO 'UTO', valid MRZ)",
    widthMm: W,
    heightMm: H,
    dpi: 600,
    html: withViewBox(pageHtml({ widthMm: W, heightMm: H, dpi: 600, paper: "#f7eef1", css, body }), W, H),
    masks: ["print", "mrz", "photo"],
    paper: [247, 238, 241],
    kind: "passport",
    meta: { mrz: [l1, l2] },
  };
}
