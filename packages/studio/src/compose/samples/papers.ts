/** Invented papers and cards for sample pictures: receipts, identity cards, a passport. Clearly marked as samples. */
import { contextOf, makeCanvas } from "../kit/canvas.ts";
import { alpha, darken, lighten } from "../kit/color.ts";
import { at, disc, fillBox, linear, paperTexture, ring, roundRect, rule, scoped, svg } from "../kit/draw.ts";
import { seeded } from "../kit/math.ts";
import { put, type, typeFit, type TypeSpec } from "../kit/type.ts";
import { pick } from "../registry/slots.ts";
import type { Canvas, Ctx, Lang } from "../types.ts";
import { IAN, NORA, type Person, person, SUMMER } from "./people.ts";

// ---------------------------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------------------------

interface Receipt {
  shop: string;
  no: string;
  when: string;
  rows: readonly (readonly [string, string])[];
  total: string;
  foot: string;
}

const receipts = (l: Lang): readonly Receipt[] => {
  const word = { total: pick(l, "合計", "合计", "TOTAL"), thanks: pick(l, "謝謝光臨", "谢谢惠顾", "Thank you!") };
  return pick<readonly Receipt[]>(
    l,
    [
      { shop: "慢慢咖啡", no: "0148", when: "2026-12-18 08:41", rows: [["拿鐵 大杯", "130"], ["海鹽可頌", "85"]], total: `${word.total}  215`, foot: word.thanks },
      { shop: "島嶼高鐵", no: "T-7702", when: "2026-12-18 09:16", rows: [["台北 → 左營", "1,490"], ["07 車 12A", ""], ["對號座", ""]], total: `${word.total}  1,490`, foot: "請保留車票至出站" },
      { shop: "臨港商旅", no: "R-1204", when: "2026-12-19 11:02", rows: [["標準雙人房 1 晚", "2,680"], ["早餐 2 份", "360"], ["停車", "200"], ["洗衣", "150"], ["服務費", "304"]], total: `${word.total}  3,694`, foot: "統一編號 00000148" },
      { shop: "巷口小館", no: "A 27", when: "2026-12-18 12:33", rows: [["番茄牛腩麵", "180"], ["燙青菜", "50"], ["紅茶", "30"]], total: `${word.total}  260`, foot: word.thanks },
      { shop: "平安計程車", no: "TX-512", when: "2026-12-18 18:20", rows: [["里程 8.4 km", "265"]], total: `${word.total}  265`, foot: "服務電話 02-5550-0148" },
      { shop: "文心文具行", no: "8841", when: "2026-12-19 15:47", rows: [["A4 影印紙", "110"], ["原子筆 ×5", "75"], ["資料夾 ×10", "90"], ["標籤貼紙", "45"]], total: `${word.total}  320`, foot: word.thanks },
    ],
    [
      { shop: "慢慢咖啡", no: "0148", when: "2026-12-18 08:41", rows: [["拿铁 大杯", "32.00"], ["海盐可颂", "18.00"]], total: `${word.total}  50.00`, foot: word.thanks },
      { shop: "江南高铁", no: "G 7702", when: "2026-12-18 09:16", rows: [["杭州东 → 上海虹桥", "73.00"], ["07 车 12A", ""], ["二等座", ""]], total: `${word.total}  73.00`, foot: "请妥善保管车票" },
      { shop: "临港商务酒店", no: "R-1204", when: "2026-12-19 11:02", rows: [["标准双床房 1 晚", "428.00"], ["早餐 2 份", "76.00"], ["停车", "30.00"], ["洗衣", "45.00"], ["服务费", "20.00"]], total: `${word.total}  599.00`, foot: "发票请扫码申请" },
      { shop: "巷口小馆", no: "A 27", when: "2026-12-18 12:33", rows: [["番茄牛腩面", "36.00"], ["清炒时蔬", "16.00"], ["酸梅汤", "8.00"]], total: `${word.total}  60.00`, foot: word.thanks },
      { shop: "平安出租车", no: "TX-512", when: "2026-12-18 18:20", rows: [["里程 8.4 km", "31.00"]], total: `${word.total}  31.00`, foot: "服务电话 0571-5550-0148" },
      { shop: "文心文具店", no: "8841", when: "2026-12-19 15:47", rows: [["A4 复印纸", "25.00"], ["中性笔 ×5", "15.00"], ["文件夹 ×10", "22.00"], ["标签贴纸", "9.00"]], total: `${word.total}  71.00`, foot: word.thanks },
    ],
    [
      { shop: "SLOW COFFEE", no: "0148", when: "2026-12-18 08:41", rows: [["Latte, large", "5.20"], ["Sea salt croissant", "3.80"]], total: `${word.total}  $9.00`, foot: word.thanks },
      { shop: "COAST RAIL", no: "T-7702", when: "2026-12-18 09:16", rows: [["Portland → Seattle", "42.00"], ["Coach 7, seat 12A", ""], ["One way", ""]], total: `${word.total}  $42.00`, foot: "Keep this ticket" },
      { shop: "HARBOR INN", no: "R-1204", when: "2026-12-19 11:02", rows: [["Twin room, 1 night", "138.00"], ["Breakfast ×2", "24.00"], ["Parking", "18.00"], ["Laundry", "12.00"], ["City tax", "9.60"]], total: `${word.total}  $201.60`, foot: "We hope to see you again" },
      { shop: "CORNER KITCHEN", no: "A 27", when: "2026-12-18 12:33", rows: [["Beef noodles", "14.50"], ["Greens", "5.00"], ["Iced tea", "3.00"]], total: `${word.total}  $22.50`, foot: word.thanks },
      { shop: "CITY CAB", no: "TX-512", when: "2026-12-18 18:20", rows: [["8.4 km", "18.40"]], total: `${word.total}  $18.40`, foot: "Call 555-0148" },
      { shop: "PAPER & CO.", no: "8841", when: "2026-12-19 15:47", rows: [["Copy paper A4", "6.90"], ["Pens ×5", "7.50"], ["Folders ×10", "9.00"], ["Labels", "3.20"]], total: `${word.total}  $26.60`, foot: word.thanks },
    ],
  );
};

/** One of six till receipts, `width` px wide. */
export function receipt(index: number, lang: Lang, width = 520): Canvas {
  const list = receipts(lang);
  const r = list[index % list.length] as Receipt;
  const H = 332 + r.rows.length * 40 + (index % 3) * 46;
  const c = makeCanvas(width, (width * H) / 420);
  const ctx = contextOf(c);
  ctx.scale(width / 420, width / 420);
  fillBox(ctx, { x: 0, y: 0, w: 420, h: H }, index % 2 ? "#FDFCF8" : "#FBFAF6");
  const ink = "#2C2D33";
  const t = (s: string, size: number, more: Partial<TypeSpec> = {}) => type(s, { face: "sans", size, lang, maxLines: 1, maxWidth: 372, breaks: "fill", ...more });
  let y = 30;
  y = put(ctx, t(r.shop, 31, { weight: 700, align: "center", tracking: lang === "en" ? 0.04 : 0.1 }), 210, y, ink) + 16;
  y = put(ctx, t(`No. ${r.no}`, 16, { align: "center", face: "mono" }), 210, y, "#5A5C66") + 7;
  y = put(ctx, t(r.when, 16, { align: "center", face: "mono" }), 210, y, "#5A5C66") + 17;
  rule(ctx, 24, y, 396, y, "#74767F", 1.6, [5, 5]);
  y += 16;
  for (const [a, b] of r.rows) {
    put(ctx, t(a, 21, { maxWidth: 270 }), 24, y, ink);
    put(ctx, t(b, 21, { face: "mono", align: "right" }), 396, y, ink, { anchor: "right" });
    y += 40;
  }
  rule(ctx, 24, y, 396, y, "#74767F", 1.6, [5, 5]);
  y += 18;
  y = put(ctx, t(r.total, 29, { weight: 700, align: "right" }), 396, y, ink, { anchor: "right" }) + 24;
  const rnd = seeded(index * 31 + 9);
  for (let x = 70; x < 350; ) {
    const w = rnd.pick([2, 2, 3, 4, 6]);
    fillBox(ctx, { x, y, w, h: 48 }, ink);
    x += w + rnd.pick([2, 3, 4, 5]);
  }
  y += 62;
  put(ctx, t(r.foot, 16, { align: "center" }), 210, y, "#5A5C66");
  // Torn lower edge
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  ctx.moveTo(-2, H + 2);
  for (let x = -2; x <= 424; x += 12) {
    ctx.lineTo(x, H - 2);
    ctx.lineTo(x + 6, H - 9);
  }
  ctx.lineTo(424, H + 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = linear(ctx, 0, 0, 420, H, [[0, "rgba(90,80,60,0.03)"], [0.5, "rgba(255,255,255,0)"], [1, "rgba(90,80,60,0.08)"]]);
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillRect(0, 0, 420, H);
  return c;
}

// ---------------------------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------------------------

/** Fine wavy lines, as printed under the text of official papers. */
function guilloche(ctx: Ctx, w: number, h: number, color: string, seed: number): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(w, h) / 1100;
  for (let i = 0; i < 34; i++) {
    ctx.beginPath();
    for (let j = 0; j <= 60; j++) {
      const x = (j / 60) * w;
      const y = h * 0.5 + Math.sin(j / 7 + i * 0.16 + seed) * h * 0.24 * Math.cos(i * 0.09) + (i - 17) * h * 0.03;
      if (j === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function facePhoto(ctx: Ctx, x: number, y: number, w: number, h: number, p: Person, mono = false): void {
  scoped(ctx, () => {
    ctx.beginPath();
    roundRect(ctx, { x, y, w, h }, w * 0.03);
    ctx.clip();
    fillBox(ctx, { x, y, w, h }, linear(ctx, 0, y, 0, y + h, [[0, "#EEF2F7"], [1, "#D3DDE8"]]));
    const k = w / 430;
    at(ctx, x + w / 2, y + h - 350 * k, { scale: k }, () => person(ctx, p));
    if (mono) {
      ctx.globalCompositeOperation = "saturation";
      ctx.fillStyle = "#808080";
      ctx.fillRect(x, y, w, h);
    }
  });
}

function chip(ctx: Ctx, x: number, y: number, s: number): void {
  fillBox(ctx, { x, y, w: s * 1.26, h: s }, linear(ctx, x, y, x + s, y + s, [[0, "#F0D898"], [0.5, "#D7B25C"], [1, "#EFD9A0"]]), s * 0.16);
  ctx.strokeStyle = "rgba(120,86,30,0.6)";
  ctx.lineWidth = s * 0.03;
  ctx.beginPath();
  roundRect(ctx, { x: x + s * 0.42, y: y + s * 0.3, w: s * 0.42, h: s * 0.4 }, s * 0.08);
  for (const t of [0.3, 0.7]) {
    ctx.moveTo(x, y + s * t);
    ctx.lineTo(x + s * 0.42, y + s * t);
    ctx.moveTo(x + s * 0.84, y + s * t);
    ctx.lineTo(x + s * 1.26, y + s * t);
  }
  ctx.stroke();
}

export interface CardLook {
  title: string;
  subtitle: string;
  color: string;
  paper: readonly [string, string];
  person: Person;
  rows: readonly (readonly [string, string])[];
  number: string;
  chip?: boolean;
  /** Coloured band behind the title. */
  band?: boolean;
}

/** Front of a plastic card, 1012 × 638 (ID-1) unless told otherwise. */
export function cardFront(o: CardLook, lang: Lang, width = 1012, height = 638): Canvas {
  const c = makeCanvas(width, height);
  const ctx = contextOf(c);
  const k = width / 1012;
  const H = height / k;
  ctx.scale(k, k);
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, { x: 0, y: 0, w: 1012, h: H }, 38);
  ctx.clip();
  fillBox(ctx, { x: 0, y: 0, w: 1012, h: H }, linear(ctx, 0, 0, 1012, H, [[0, o.paper[0]], [1, o.paper[1]]]));
  guilloche(ctx, 1012, H, alpha(o.color, 0.2), 1);
  let top = 40;
  if (o.band) {
    fillBox(ctx, { x: 0, y: 0, w: 1012, h: 118 }, linear(ctx, 0, 0, 1012, 0, [[0, o.color], [1, lighten(o.color, 0.16)]]));
    top = 30;
  }
  const head = o.band ? "#FFFFFF" : darken(o.color, 0.25);
  put(ctx, typeFit(o.title, { face: "sans", size: 40, weight: 700, lang, maxWidth: 620, maxLines: 1, tracking: lang === "en" ? 0.02 : 0.14 }), 44, top, head);
  put(ctx, typeFit(o.subtitle, { face: "sans", size: 19, weight: 500, lang: "en", maxWidth: 560, maxLines: 1, tracking: 0.06 }), 45, top + 49, alpha(head, 0.8));
  // Sample mark, so that nobody mistakes it for a real document
  const mark = type("SAMPLE 樣本", { face: "sans", size: 21, weight: 700, lang: "zh-Hant", tracking: 0.08 });
  ctx.strokeStyle = o.band ? "rgba(255,255,255,0.85)" : alpha(o.color, 0.8);
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  roundRect(ctx, { x: 968 - mark.w - 28, y: 40, w: mark.w + 28, h: 40 }, 20);
  ctx.stroke();
  put(ctx, mark, 954 - mark.w, 49.5, o.band ? "#FFFFFF" : o.color);

  facePhoto(ctx, 44, 152, 270, 346, o.person);
  let y = 156;
  for (const [a, b] of o.rows) {
    put(ctx, type(a, { face: "sans", size: 19, lang, weight: 500 }), 352, y, alpha(darken(o.color, 0.3), 0.72));
    put(ctx, typeFit(b, { face: "sans", size: 31, lang, weight: 600, maxWidth: o.chip ? 440 : 600, maxLines: 1 }), 352, y + 25, "#1F2430");
    y += 82;
  }
  if (o.chip) chip(ctx, 850, 168, 86);
  put(ctx, type(o.number, { face: "mono", size: 34, weight: 600, lang: "en", tracking: 0.06 }), 44, H - 88, "#1F2430");
  facePhoto(ctx, 866, H - 170, 100, 128, o.person, true);
  ctx.fillStyle = linear(ctx, 0, 0, 1012, H, [[0, "rgba(255,255,255,0.3)"], [0.4, "rgba(255,255,255,0)"], [0.62, "rgba(255,255,255,0.14)"], [0.7, "rgba(255,255,255,0)"], [1, "rgba(0,0,0,0.06)"]]);
  ctx.fillRect(0, 0, 1012, H);
  ctx.restore();
  return c;
}

export function cardBack(o: Pick<CardLook, "color" | "paper"> & { rows: readonly (readonly [string, string])[]; stripe?: boolean; codes?: boolean; note: string }, lang: Lang, width = 1012, height = 638): Canvas {
  const c = makeCanvas(width, height);
  const ctx = contextOf(c);
  const k = width / 1012;
  const H = height / k;
  ctx.scale(k, k);
  ctx.save();
  ctx.beginPath();
  roundRect(ctx, { x: 0, y: 0, w: 1012, h: H }, 38);
  ctx.clip();
  fillBox(ctx, { x: 0, y: 0, w: 1012, h: H }, linear(ctx, 1012, 0, 0, H, [[0, o.paper[0]], [1, o.paper[1]]]));
  guilloche(ctx, 1012, H, alpha(o.color, 0.18), 3);
  let y = 60;
  if (o.stripe) {
    fillBox(ctx, { x: 0, y: 46, w: 1012, h: 108 }, "#25262C");
    y = 196;
  }
  for (const [a, b] of o.rows) {
    put(ctx, type(a, { face: "sans", size: 20, lang, weight: 500 }), 52, y, alpha(darken(o.color, 0.3), 0.72));
    put(ctx, typeFit(b, { face: "sans", size: 29, lang, weight: 600, maxWidth: 640, maxLines: 1 }), 52, y + 26, "#1F2430");
    y += 80;
  }
  if (o.codes) {
    const rnd = seeded(19);
    for (let i = 0; i < 3; i++) {
      const line = Array.from({ length: 30 }, () => rnd.pick([..."<<<<<<<ABCDEFGHJKLMNPRSTUVWXYZ0123456789"])).join("");
      put(ctx, type(line, { face: "mono", size: 36, weight: 500, lang: "en", tracking: 0.22 }), 50, H - 178 + i * 48, "#2A2D36");
    }
  } else {
    fillBox(ctx, { x: 52, y: H - 128, w: 330, h: 66 }, "#FFFFFF");
    const rnd = seeded(29);
    for (let x = 64; x < 372; ) {
      const w = rnd.pick([2, 3, 4, 6]);
      fillBox(ctx, { x, y: H - 120, w, h: 50 }, "#1F2430");
      x += w + rnd.pick([3, 4, 5]);
    }
    put(ctx, typeFit(o.note, { face: "sans", size: 19, lang, maxWidth: 500, maxLines: 2, lineHeight: 1.5 }), 420, H - 126, alpha(darken(o.color, 0.3), 0.8));
  }
  disc(ctx, 880, 260, 66, alpha(o.color, 0.12));
  ring(ctx, 880, 260, 66, alpha(o.color, 0.5), 3);
  ring(ctx, 880, 260, 56, alpha(o.color, 0.4), 1.4);
  ctx.fillStyle = alpha(o.color, 0.5);
  at(ctx, 880, 260, { scale: 1.5 }, () => ctx.fill(svg("M0-28L7-9L27-9L11 4L17 24L0 12L-17 24L-11 4L-27-9L-7-9Z")));
  ctx.restore();
  return c;
}

const BLUE = "#2C5E9E";
export function idFront(lang: Lang): Canvas {
  return cardFront(
    {
      title: pick(lang, "身分證", "居民身份证", "Identity Card"), subtitle: "IDENTITY CARD · SPECIMEN", color: BLUE, paper: ["#EAF2FA", "#CFE0F1"], person: NORA, number: "A 000 000 148", chip: true,
      rows: pick(lang, [["姓名", "陳語彤"], ["出生日期", "1994 年 5 月 20 日"], ["性別 / 國籍", "女 / 樣本國"], ["有效期限", "2034.05.19"]], [["姓名", "陈语彤"], ["出生日期", "1994 年 5 月 20 日"], ["性别 / 国籍", "女 / 样本国"], ["有效期限", "2034.05.19"]], [["Name", "Nora Chen"], ["Date of birth", "20 May 1994"], ["Sex / Nationality", "F / Utopia"], ["Valid until", "19 May 2034"]]),
    },
    lang,
  );
}
export function idBack(lang: Lang): Canvas {
  return cardBack({ color: BLUE, paper: ["#EAF2FA", "#CFE0F1"], codes: true, note: "", rows: pick(lang, [["住址", "示範市範例路 100 號 5 樓"], ["發證機關", "樣本市政府"], ["發證日期", "2024.05.20"]], [["住址", "示范市范例路 100 号 5 层"], ["签发机关", "样本市公安局"], ["签发日期", "2024.05.20"]], [["Address", "100 Example Road, Sample City"], ["Authority", "City of Utopia"], ["Date of issue", "20 May 2024"]]) }, lang);
}
export function studentFront(lang: Lang): Canvas {
  return cardFront(
    {
      title: pick(lang, "島嶼大學", "岛屿大学", "Island University"), subtitle: "STUDENT CARD", color: "#1F6B57", paper: ["#F5FAF6", "#DCEDE3"], person: SUMMER, number: "S 2026 0148", band: true,
      rows: pick(lang, [["姓名", "許知夏"], ["系所", "資訊管理學系"], ["學制", "大學部 四年級"], ["有效期限", "2027.07.31"]], [["姓名", "许知夏"], ["院系", "信息管理学院"], ["层次", "本科 四年级"], ["有效期至", "2027.07.31"]], [["Name", "Summer Xu"], ["Department", "Information Systems"], ["Programme", "BSc, year 4"], ["Valid until", "31 July 2027"]]),
    },
    lang,
  );
}
export function studentBack(lang: Lang): Canvas {
  return cardBack({ color: "#1F6B57", paper: ["#F5FAF6", "#DCEDE3"], stripe: true, note: pick(lang, "拾獲本證請寄回島嶼大學教務處。本證限本人使用。", "拾到本证请寄回岛屿大学教务处。本证仅限本人使用。", "If found, please return to the registrar's office, Island University."), rows: pick(lang, [["學號", "S 2026 0148"], ["校園悠遊", "圖書館・宿舍・餐廳"]], [["学号", "S 2026 0148"], ["校园一卡通", "图书馆・宿舍・食堂"]], [["Student no.", "S 2026 0148"], ["Access", "Library, halls, canteen"]]) }, lang);
}
export function licenceFront(lang: Lang, cn = false): Canvas {
  const color = cn ? "#7A5A2A" : "#A3476B";
  return cardFront(
    {
      title: pick(lang, "駕駛執照", cn ? "机动车驾驶证" : "驾驶执照", "Driving Licence"), subtitle: "DRIVING LICENCE · SPECIMEN", color, paper: cn ? ["#FBF8EF", "#EDE4CC"] : ["#FBF0F4", "#EED7E1"], person: IAN, number: "D 000 148 200",
      rows: pick(lang, [["姓名", "林予安"], ["駕照種類", "普通小型車"], ["出生日期", "1991.09.03"], ["有效期限", "2031.09.02"]], [["姓名", "林予安"], ["准驾车型", "C1"], ["初次领证日期", "2014-06-18"], ["有效期限", "2024-06-18 至 2034-06-18"]], [["Name", "Ian Lin"], ["Categories", "B, B1"], ["Date of birth", "3 Sep 1991"], ["Valid until", "2 Sep 2031"]]),
    },
    lang,
    1012,
    cn ? 690 : 638,
  );
}
export function licenceBack(lang: Lang, cn = false): Canvas {
  return cardBack({ color: cn ? "#7A5A2A" : "#A3476B", paper: cn ? ["#FBF8EF", "#EDE4CC"] : ["#FBF0F4", "#EED7E1"], note: pick(lang, "駕駛時請隨身攜帶。", "驾驶时请随身携带。", "Carry this licence when driving."), rows: pick(lang, [["持照條件", "須配戴眼鏡"], ["審驗日期", "2027.09.03"], ["發照日期", "2024.06.18"]], [["档案编号", "0000 0014 8000"], ["记录", "请于有效期满前九十日内申请换证"], ["住址", "示范市范例路 100 号"]], [["Conditions", "Glasses or lenses"], ["Address", "100 Example Road"], ["Issued", "18 June 2024"]]) }, lang, 1012, cn ? 690 : 638);
}

// ---------------------------------------------------------------------------------------------
// Booklets
// ---------------------------------------------------------------------------------------------

/** The open passport: personal page below, signature page above (as it lies on a table, turned upright side by side here). */
export function passportSpread(lang: Lang, width = 1500): Canvas {
  // Two pages of 125 × 88 mm on top of each other.
  const c = makeCanvas(width, (width * 176) / 125);
  const ctx = contextOf(c);
  ctx.scale(width / 1250, width / 1250);
  fillBox(ctx, { x: 0, y: 0, w: 1250, h: 1760 }, "#F3ECDF");
  scoped(ctx, () => guilloche(ctx, 1250, 880, "rgba(150,70,90,0.22)", 2));
  scoped(ctx, () => {
    ctx.translate(0, 880);
    guilloche(ctx, 1250, 880, "rgba(60,90,150,0.24)", 5);
  });
  ctx.fillStyle = linear(ctx, 0, 0, 0, 1760, [[0, "rgba(120,90,50,0.04)"], [0.47, "rgba(120,90,50,0.02)"], [0.5, "rgba(80,56,30,0.32)"], [0.53, "rgba(120,90,50,0.02)"], [1, "rgba(120,90,50,0.05)"]]);
  ctx.fillRect(0, 0, 1250, 1760);
  // Upper page
  const word = (hant: string, hans: string, en: string) => pick(lang, hant, hans, en);
  put(ctx, type(word("持照人簽名", "持照人签名", "Signature of bearer"), { face: "serif", size: 27, lang }), 90, 596, "#5B4A42");
  rule(ctx, 90, 760, 700, 760, "#8C7A6E", 2);
  ctx.strokeStyle = "#22356E";
  ctx.lineWidth = 7;
  ctx.lineCap = "round";
  at(ctx, 210, 715, { scale: 1.3 }, () => ctx.stroke(svg("M0 10C20-60 60-70 50-10C44 30 10 20 40-10C70-40 90-30 84 0C80 24 110 6 122-16C130-32 140-20 132 0C126 18 150 12 164-8C176-26 190-20 180 2C172 20 220 0 262-22")));
  put(ctx, typeFit(word("請妥善保管本護照。如有遺失，請立即向發照機關申報。", "请妥善保管本护照。如有遗失，请立即向签发机关申报。", "This passport is a valuable document. Report its loss to the issuing authority at once."), { face: "serif", size: 27, lang, maxWidth: 900, maxLines: 3, lineHeight: 1.7 }), 90, 130, "#5B4A42");
  ctx.save();
  ctx.globalAlpha = 0.5;
  ring(ctx, 1010, 250, 116, "#A6485B", 5);
  ring(ctx, 1010, 250, 98, "#A6485B", 2);
  ctx.fillStyle = "#A6485B";
  at(ctx, 1010, 250, { scale: 2.4 }, () => ctx.fill(svg("M0-28L7-9L27-9L11 4L17 24L0 12L-17 24L-11 4L-27-9L-7-9Z")));
  ctx.restore();
  // Personal page
  ctx.translate(0, 880);
  put(ctx, type(word("樣本國　護照", "样本国　护照", "UTOPIA  ·  PASSPORT"), { face: "serif", size: 40, weight: 700, lang, tracking: 0.08 }), 90, 58, "#7A2A3C");
  put(ctx, type("SPECIMEN", { face: "sans", size: 25, weight: 700, lang: "en", tracking: 0.2 }), 1160, 66, "rgba(122,42,60,0.6)", { anchor: "right" });
  facePhoto(ctx, 90, 150, 330, 424, NORA);
  const rows: readonly (readonly [string, string, number, number])[] = [
    [word("姓 / Surname", "姓 / Surname", "Surname"), word("陳 CHEN", "陈 CHEN", "CHEN"), 460, 0],
    [word("名 / Given names", "名 / Given names", "Given names"), word("語彤 NORA", "语彤 NORA", "NORA"), 460, 1],
    [word("出生日期", "出生日期", "Date of birth"), "20 MAY / 1994", 460, 2],
    [word("發照日期", "签发日期", "Date of issue"), "12 JAN / 2025", 460, 3],
    [word("護照號碼", "护照号码", "Passport no."), "X00001480", 850, 0],
    [word("性別", "性别", "Sex"), "F", 850, 1],
    [word("國籍", "国籍", "Nationality"), "UTOPIA", 850, 2],
    [word("有效期限", "有效期至", "Date of expiry"), "11 JAN / 2035", 850, 3],
  ];
  for (const [a, b, x, i] of rows) {
    put(ctx, type(a, { face: "sans", size: 20, lang }), x, 152 + i * 106, "#7C6E68");
    put(ctx, typeFit(b, { face: "sans", size: 31, weight: 600, lang, maxWidth: 330, maxLines: 1 }), x, 180 + i * 106, "#26272E");
  }
  fillBox(ctx, { x: 0, y: 640, w: 1250, h: 240 }, "rgba(255,255,255,0.45)");
  for (const [i, s] of ["P<UTOCHEN<<NORA<<<<<<<<<<<<<<<<<<<<<<<<<<<<<", "X000014806UTO9405206F3501119<<<<<<<<<<<<<<04"].entries()) {
    put(ctx, typeFit(s, { face: "mono", size: 41, weight: 500, lang: "en", maxWidth: 1090, maxLines: 1, breaks: "fill", min: 20 }), 80, 696 + i * 66, "#1F2026");
  }
  paperTexture(ctx, { x: 0, y: -880, w: 1250, h: 1760 }, 0.06, 1.6);
  return c;
}

/** One half of an open student booklet, 85 × 120 mm. */
export function booklet(side: "photo" | "stamps", lang: Lang, width = 850): Canvas {
  const c = makeCanvas(width, (width * 120) / 85);
  const ctx = contextOf(c);
  ctx.scale(width / 850, width / 850);
  fillBox(ctx, { x: 0, y: 0, w: 850, h: 1200 }, "#F7F3E8");
  guilloche(ctx, 850, 1200, "rgba(70,120,100,0.16)", side === "photo" ? 1 : 4);
  strokeFrame(ctx, 46, 46, 758, 1108, "#2E7560");
  const w = (a: string, b: string, e: string) => pick(lang, a, b, e);
  if (side === "photo") {
    put(ctx, type(w("學生證", "学生证", "STUDENT ID"), { face: "serif", size: 56, weight: 700, lang, tracking: lang === "en" ? 0.08 : 0.4 }), 425, 104, "#24614F", { anchor: "center" });
    facePhoto(ctx, 285, 210, 280, 360, SUMMER);
    const rows = pick(lang, [["姓名", "許知夏"], ["學號", "20230148"], ["系別", "資訊管理學系"], ["入學", "2023 年 9 月"]], [["姓名", "许知夏"], ["学号", "20230148"], ["院系", "信息管理学院"], ["入学", "2023 年 9 月"]], [["Name", "Summer Xu"], ["No.", "20230148"], ["School", "Information Systems"], ["Since", "September 2023"]]) as readonly (readonly [string, string])[];
    rows.forEach(([a, b], i) => {
      const y = 640 + i * 104;
      put(ctx, type(a, { face: "serif", size: 34, lang }), 130, y, "#4C5F57");
      put(ctx, typeFit(b, { face: "kai", size: 40, lang, maxWidth: 420, maxLines: 1 }), 292, y - 4, "#20242A");
      rule(ctx, 280, y + 48, 720, y + 48, "#8FAAA0", 2);
    });
    ctx.save();
    ctx.globalAlpha = 0.62;
    seal(ctx, 580, 560, 108, "#C4322B", w("島嶼大學", "岛屿大学", "ISLAND"), lang);
    ctx.restore();
  } else {
    put(ctx, type(w("註冊紀錄", "注册记录", "REGISTRATION"), { face: "serif", size: 46, weight: 700, lang, tracking: lang === "en" ? 0.08 : 0.3 }), 425, 108, "#24614F", { anchor: "center" });
    for (let i = 0; i < 8; i++) {
      const x = 108 + (i % 2) * 324;
      const y = 206 + Math.floor(i / 2) * 222;
      strokeFrame(ctx, x, y, 310, 208, "#8FAAA0");
      put(ctx, type(w(`第 ${i + 1} 學期`, `第 ${i + 1} 学期`, `Term ${i + 1}`), { face: "serif", size: 26, lang }), x + 18, y + 16, "#6E8078");
      if (i < 7) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        at(ctx, x + 176, y + 122, { rotate: (((i * 37) % 11) - 5) * 0.05 }, () => {
          ctx.strokeStyle = i % 3 === 1 ? "#2B58A8" : "#C4322B";
          ctx.lineWidth = 5;
          ctx.strokeRect(-104, -38, 208, 76);
          put(ctx, type(w("已註冊", "已注册", "REGISTERED"), { face: "sans", size: lang === "en" ? 27 : 38, weight: 700, lang, tracking: 0.08 }), 0, lang === "en" ? -14 : -20, i % 3 === 1 ? "#2B58A8" : "#C4322B", { anchor: "center" });
        });
        ctx.restore();
      }
    }
  }
  ctx.fillStyle = side === "photo" ? linear(ctx, 760, 0, 850, 0, [[0, "rgba(60,44,20,0)"], [1, "rgba(60,44,20,0.24)"]]) : linear(ctx, 0, 0, 90, 0, [[0, "rgba(60,44,20,0.24)"], [1, "rgba(60,44,20,0)"]]);
  ctx.fillRect(0, 0, 850, 1200);
  paperTexture(ctx, { x: 0, y: 0, w: 850, h: 1200 }, 0.06, 1.6);
  return c;
}
function strokeFrame(ctx: Ctx, x: number, y: number, w: number, h: number, color: string): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.strokeRect(x, y, w, h);
}

/** Round office seal with text around a star. */
export function seal(ctx: Ctx, x: number, y: number, r: number, color: string, text: string, lang: Lang): void {
  ring(ctx, x, y, r, color, r * 0.05);
  ctx.fillStyle = color;
  at(ctx, x, y, { scale: r / 80 }, () => ctx.fill(svg("M0-28L7-9L27-9L11 4L17 24L0 12L-17 24L-11 4L-27-9L-7-9Z")));
  const chars = [...text];
  const step = Math.min(0.62, 4.1 / Math.max(1, chars.length));
  chars.forEach((ch, i) => {
    const a = (i - (chars.length - 1) / 2) * step;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    put(ctx, type(ch, { face: "serif", size: r * 0.3, weight: 700, lang }), 0, -r * 0.86, color, { anchor: "center" });
    ctx.restore();
  });
}

/** A round company seal on transparent ground (made-up company). */
export function sampleSeal(lang: Lang, size = 480): Canvas {
  const c = makeCanvas(size, size);
  const ctx = contextOf(c);
  ctx.scale(size / 240, size / 240);
  seal(ctx, 120, 120, 112, "#C9261E", pick(lang, "雲朵生活科技股份有限公司", "云朵生活科技有限公司", "CLOUDLET LIVING"), lang);
  return c;
}

/** Handwritten signature on transparent ground. */
export function sampleSignature(width = 640): Canvas {
  const c = makeCanvas(width, width * 0.42);
  const ctx = contextOf(c);
  ctx.scale(width / 320, width / 320);
  ctx.strokeStyle = "#1C2F66";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4.2;
  at(ctx, 30, 78, { scale: 0.98 }, () => {
    ctx.stroke(svg("M8 30C20-30 46-70 58-54C66-40 38 10 14 34C40 4 78-26 86-14C92-4 66 22 80 26C96 30 116-10 128-8C138-6 116 24 130 24C146 24 158-14 172-12C184-10 158 28 176 26C204 22 232-20 262-38"));
    ctx.lineWidth = 3;
    ctx.stroke(svg("M36 48C92 38 170 34 236 14"));
  });
  return c;
}

