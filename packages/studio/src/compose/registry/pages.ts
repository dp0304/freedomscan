/** Layouts that arrange pictures: collage, long image, evidence sheet, ID photos and copies, codes. */
import type { CollageOptions, Lang, LocalText, LongImageOptions, QrData, QrStyle, Slot, TemplateGroup, TemplateInfo } from "../types.ts";
import { L, pick, S, slot } from "./slots.ts";

const A4 = 210 / 297;

const entry = (
  group: TemplateGroup,
  id: string,
  name: LocalText,
  aspect: number,
  slots: readonly Slot[],
  sample: (lang: Lang) => Record<string, unknown>,
): TemplateInfo => ({ id, group, name, aspect, slots, sample });

const caption = slot("caption", "text", L("標題文字", "标题文字", "Caption"), { max: 30 });

/** `sample()` returns `CollageOptions`. */
const collage = (id: string, name: LocalText, aspect: number, options: (lang: Lang) => CollageOptions): TemplateInfo =>
  entry("collage", id, name, aspect, [slot("photos", "photos", L("圖片", "图片", "Pictures"), { required: true }), caption], (lang) => ({ ...options(lang) }));

export const COLLAGE_TEMPLATES: readonly TemplateInfo[] = [
  collage("collage-1", L("一頁一張", "一页一张", "One per page"), A4, () => ({ layout: "grid", perSheet: 1 })),
  collage("collage-2", L("一頁兩張", "一页两张", "Two per page"), 1 / A4, () => ({ layout: "grid", perSheet: 2, border: "hairline" })),
  collage("collage-3", L("一頁三張", "一页三张", "Three per page"), A4, () => ({ layout: "grid", perSheet: 3 })),
  collage("collage-4", L("一頁四張", "一页四张", "Four per page"), A4, () => ({ layout: "grid", perSheet: 4, border: "hairline" })),
  collage("collage-6", L("一頁六張", "一页六张", "Six per page"), A4, () => ({ layout: "grid", perSheet: 6, border: "hairline" })),
  collage("collage-8", L("一頁八張", "一页八张", "Eight per page"), 1 / A4, () => ({ layout: "grid", perSheet: 8, border: "hairline" })),
  collage("collage-9", L("九宮格", "九宫格", "Nine per page"), A4, () => ({ layout: "grid", perSheet: 9 })),
  collage("collage-hero", L("一大多小", "一大多小", "One large"), A4, () => ({ layout: "hero", perSheet: 4 })),
  collage("collage-mosaic", L("自由拼圖", "自由拼图", "Free ratios"), A4, (l) => ({ layout: "mosaic", perSheet: 6, border: "paper", background: "#F4F1EA", caption: pick(l, "週末小旅行 · 2026 秋", "周末小旅行 · 2026 秋", "Weekend away · autumn 2026") })),
  collage("collage-receipts", L("票據並排", "票据并排", "Receipts side by side"), A4, (l) => ({ layout: "masonry", perSheet: 6, border: "hairline", numbers: true, caption: pick(l, "十二月差旅單據", "十二月差旅票据", "Travel receipts, December") })),
  collage("collage-id-card", L("證件正反面", "证件正反面", "ID card, both sides"), A4, () => ({ layout: "id-card" })),
  collage("collage-passport", L("護照攤開", "护照摊开", "Passport spread"), A4, () => ({ layout: "passport" })),
];

/** `sample()` returns `LongImageOptions`. */
const long = (id: string, name: LocalText, options: (lang: Lang) => LongImageOptions): TemplateInfo =>
  entry("long", id, name, 9 / 21, [slot("photos", "photos", L("頁面", "页面", "Pages"), { required: true }), S.title, slot("subtitle", "text", L("副標題", "副标题", "Subtitle"), { max: 30 }), slot("footer", "text", L("頁尾文字", "页尾文字", "Footer"), { max: 30 })], (lang) => ({ ...options(lang) }));

export const LONG_TEMPLATES: readonly TemplateInfo[] = [
  long("long-plain", L("無縫長圖", "无缝长图", "Seamless"), () => ({ look: "plain" })),
  long("long-gap", L("留白長圖", "留白长图", "With gaps"), () => ({ look: "gap", pageNumbers: true })),
  long("long-paper", L("紙張長圖", "纸张长图", "Paper"), (l) => ({
    look: "paper",
    title: pick(l, "春季新品上市 會議記錄", "春季新品上市 会议纪要", "Spring launch, meeting minutes"),
    subtitle: pick(l, "2027 年 2 月 24 日 · 共 3 頁", "2027 年 2 月 24 日 · 共 3 页", "24 February 2027 · 3 pages"),
    footer: pick(l, "由自由掃描製作", "由自由扫描制作", "Made with Freedomscan"),
    pageNumbers: true,
  })),
];

/** Form of `EvidenceInput`; device, time and SHA-256 come from the files. */
const EVIDENCE_SLOTS: readonly Slot[] = [
  slot("photos", "photos", L("照片", "照片", "Photos"), { required: true }),
  slot("subject", "text", L("事由", "事由", "Subject"), { max: 30 }),
  slot("preparedBy", "text", L("製作人", "制作人", "Prepared by"), { max: 16 }),
  slot("reference", "text", L("案件或訂單編號", "案件或订单编号", "Case or order no."), { max: 24 }),
  S.note,
];

const evidenceSample = (count: number) => (l: Lang) => {
  const hash = ["9f2c41d0b7a85e36c1f4720d9be86a53e07c5d1842fb963a70e5c48d21b69f07", "3ab7e95c02d6418f7ce0a4913b58d2f6618a07ce954b3d20f1e7690cb8a4532d", "c50e8a17d3492b6f05b1c8de7a43f96028d7105be6f4a92c3b81e70d649fa25c"];
  const photo = (i: number) => ({
    sha256: hash[i % hash.length],
    fileName: `IMG_20261222_14${String(3 + i * 4).padStart(2, "0")}11.jpg`,
    bytes: 3_482_117 + i * 271_334,
    pixels: { width: 3024, height: 4032 },
    capturedAt: `2026-12-22T14:${String(3 + i * 4).padStart(2, "0")}:11+08:00`,
    device: "Nova 12 · Android 16",
    place: pick(l, "晴川花園 3 棟 12 樓走道", "晴川花园 3 栋 12 层走廊", "Clearwater Court, block 3, floor 12"),
    coords: { lat: 25.03396, lon: 121.56447, accuracyM: 8 },
    note: i === 0 ? pick(l, "天花板漏水，地面積水約 2 公尺", "天花板漏水，地面积水约 2 米", "Leaking ceiling, about 2 m of water on the floor") : pick(l, "漏水處近照", "漏水处近照", "Close-up of the leak"),
    ...(i === 0 ? { timestamp: { authority: "Example TSA", time: "2026-12-22T14:05:02+08:00", serial: "0x4A91C27E03", policy: "1.2.3.4.1" } } : {}),
  });
  return {
    subject: pick(l, "公共走道天花板漏水", "公共走廊天花板漏水", "Ceiling leak in the shared corridor"),
    preparedBy: pick(l, "林予安", "林予安", "Ian Lin"),
    preparedAt: "2026-12-22T14:30:00+08:00",
    reference: "WR-2026-1222",
    photos: Array.from({ length: count }, (_, i) => photo(i)),
  };
};

export const EVIDENCE_TEMPLATES: readonly TemplateInfo[] = [
  entry("evidence", "evidence-single", L("電子證據 · 單張", "电子证据 · 单张", "Photo record, one per page"), A4, EVIDENCE_SLOTS, evidenceSample(1)),
  entry("evidence", "evidence-multi", L("電子證據 · 多張", "电子证据 · 多张", "Photo record, several"), A4, EVIDENCE_SLOTS, evidenceSample(3)),
];

const purpose = slot("purpose", "text", L("用途", "用途", "Purpose"), { max: 14, hint: L("例如：租屋申請", "例如：租房申请", "For example: rental application") });
const copySlots: readonly Slot[] = [
  slot("front", "photo", L("正面", "正面", "Front"), { required: true }),
  slot("back", "photo", L("反面", "反面", "Back")),
  purpose,
  slot("signature", "switch", L("加上簽名欄", "加上签名栏", "Signature lines")),
  S.date,
];

/** `sample()` returns `CardCopyOptions`. */
const copy = (id: string, name: LocalText, sample: (l: Lang) => Record<string, unknown>): TemplateInfo => entry("id", id, name, A4, copySlots, sample);

export const ID_TEMPLATES: readonly TemplateInfo[] = [
  entry("id", "id-photo-sheet", L("證件照排版", "证件照排版", "ID photo sheet"), 6 / 4, [slot("photos", "photos", L("證件照", "证件照", "ID photo"), { required: true })], () => ({ widthMm: 35, heightMm: 45, paper: "4x6" })),
  copy("id-card-copy", L("證件影本", "证件复印件", "ID card copy"), (l) => ({ kind: "id-card", purpose: pick(l, "租屋申請", "租房申请", "a rental application"), signature: true, date: "2026-12-22" })),
  copy("id-student-card", L("學生證", "学生证（卡片）", "Student card"), (l) => ({ kind: "student-card", purpose: pick(l, "學生票優惠", "学生票优惠", "a student ticket"), date: "2026-12-22" })),
  copy("id-student-booklet", L("學生證（摺頁）", "学生证（折页）", "Student ID booklet"), (l) => ({ kind: "student-booklet", purpose: pick(l, "學生票優惠", "学生票优惠", "a student ticket"), date: "2026-12-22" })),
  copy("id-driver-licence", L("駕駛執照", "驾照（卡片）", "Driving licence"), (l) => ({ kind: "driver-licence", purpose: pick(l, "租車", "租车", "a car rental"), date: "2026-12-22" })),
  copy("id-driver-licence-cn", L("駕駛證（正副頁）", "驾驶证（正副页）", "Driving licence, mainland China"), (l) => ({ kind: "driver-licence-cn", purpose: pick(l, "租車", "租车", "a car rental"), date: "2026-12-22" })),
  copy("id-passport-copy", L("護照影本", "护照复印件", "Passport copy"), (l) => ({ kind: "passport", purpose: pick(l, "申請簽證", "办理签证", "a visa application"), date: "2026-12-22" })),
];

const QR_TEXT = slot("data.text", "lines", L("內容或網址", "内容或网址", "Text or link"), { required: true, max: 300 });

/** `sample()` returns `{ data: QrData, style: QrStyle }`. */
const qr = (id: string, name: LocalText, style: QrStyle): TemplateInfo =>
  entry("qr", id, name, 1, [QR_TEXT, slot("logo", "photo", L("中間的圖片", "中间的图片", "Picture in the middle"))], () => ({ data: { type: "text", text: "https://example.com/hello" } satisfies QrData, style: { ...style } }));

export const QR_TEMPLATES: readonly TemplateInfo[] = [
  qr("qr-classic", L("經典", "经典", "Classic"), { dots: "square", eyes: "square", color: "#111827" }),
  qr("qr-rounded", L("圓角", "圆角", "Rounded"), { dots: "rounded", eyes: "rounded", color: "#1E3A8A" }),
  qr("qr-dots", L("圓點", "圆点", "Dots"), { dots: "dots", eyes: "circle", color: "#0F5132", eyeColor: "#0B3D26" }),
  qr("qr-fluid", L("流線", "流线", "Fluid"), { dots: "fluid", eyes: "rounded", color: "#7A1F3D", eyeColor: "#5B1530" }),
  qr("qr-leaf", L("葉片", "叶片", "Leaf"), { dots: "rounded", eyes: "leaf", color: "#14532D", eyeColor: "#B45309" }),
  qr("qr-gradient", L("漸層", "渐变", "Gradient"), { dots: "fluid", eyes: "rounded", color: "#2148E0", color2: "#8A2BC8" }),
  entry(
    "qr",
    "qr-poster-wifi",
    L("Wi-Fi 立牌", "Wi-Fi 立牌", "Wi-Fi sign"),
    4 / 5,
    [
      slot("data.ssid", "text", L("網路名稱", "网络名称", "Network name"), { required: true, max: 24 }),
      slot("data.password", "text", L("密碼", "密码", "Password"), { max: 24 }),
      slot("title", "text", L("標題", "标题", "Title"), { max: 14 }),
      slot("footer", "text", L("底部文字", "底部文字", "Footer"), { max: 28 }),
      slot("logo", "photo", L("中間的圖片", "中间的图片", "Picture in the middle")),
    ],
    (l) => ({ data: { type: "wifi", ssid: "SlowCoffee-Guest", password: "one-more-cup", security: "WPA" } satisfies QrData, title: pick(l, "免費 Wi-Fi", "免费 Wi-Fi", "Free Wi-Fi"), footer: pick(l, "慢慢咖啡 · 青石街 18 號", "慢慢咖啡 · 青石街 18 号", "Slow Coffee · 18 Bluestone Street") }),
  ),
  entry(
    "qr",
    "qr-poster-contact",
    L("QR 名片", "二维码名片", "Contact card"),
    4 / 5,
    [
      slot("data.name", "text", L("姓名", "姓名", "Name"), { required: true, max: 14 }),
      slot("data.title", "text", L("職稱", "职位", "Job title"), { max: 18 }),
      slot("data.company", "text", L("公司", "公司", "Company"), { max: 22 }),
      slot("data.phone", "text", L("電話", "电话", "Phone"), { max: 20 }),
      slot("data.email", "text", L("電子郵件", "邮箱", "E-mail"), { max: 32 }),
      slot("logo", "photo", L("照片或標誌", "照片或标志", "Photo or logo")),
    ],
    (l) => ({
      data: pick<QrData>(
        l,
        { type: "contact", name: "林予安", title: "資深設計師", company: "青禾設計", phone: "0912-000-148", email: "ian@example.com" },
        { type: "contact", name: "林予安", title: "资深设计师", company: "青禾设计", phone: "138-0000-0148", email: "ian@example.com" },
        { type: "contact", name: "Ian Lin", title: "Senior Designer", company: "Greenfield Design", phone: "+1 555 010 0148", email: "ian@example.com" },
      ),
      footer: pick(l, "掃描即可儲存聯絡人", "扫码保存联系人", "Scan to save this contact"),
    }),
  ),
  entry(
    "qr",
    "qr-poster-link",
    L("連結海報", "链接海报", "Link poster"),
    4 / 5,
    [slot("data.url", "text", L("網址", "网址", "Link"), { required: true, max: 200 }), slot("title", "text", L("標題", "标题", "Title"), { max: 16 }), slot("text", "lines", L("說明", "说明", "Description"), { max: 50 }), slot("footer", "text", L("底部文字", "底部文字", "Footer"), { max: 28 }), slot("logo", "photo", L("中間的圖片", "中间的图片", "Picture in the middle"))],
    (l) => ({
      data: { type: "url", url: "https://example.com/menu" } satisfies QrData,
      title: pick(l, "線上菜單", "扫码看菜单", "Our menu"),
      text: pick(l, "本週新品：桂花拿鐵、海鹽司康", "本周新品：桂花拿铁、海盐司康", "New this week: osmanthus latte, sea salt scones"),
      footer: "example.com/menu",
    }),
  ),
];

export const BARCODE_TEMPLATES: readonly TemplateInfo[] = [
  entry("barcode", "barcode-ean13", L("商品條碼 EAN-13", "商品条码 EAN-13", "Product code EAN-13"), 1.5, [slot("digits", "number", L("12 或 13 位數字", "12 或 13 位数字", "12 or 13 digits"), { required: true, max: 13 }), slot("title", "text", L("品名", "品名", "Name"), { max: 20 })], (l) => ({ type: "ean13", digits: "200000001487", title: pick(l, "手沖濾紙 100 入", "手冲滤纸 100 张", "Coffee filters, 100 pcs") })),
  entry("barcode", "barcode-code128", L("一維條碼 Code 128", "一维码 Code 128", "Code 128"), 2.4, [slot("text", "text", L("英文或數字", "英文或数字", "Letters or digits"), { required: true, max: 40 }), slot("title", "text", L("品名", "品名", "Name"), { max: 20 })], () => ({ type: "code128", text: "FS-2027-0148" })),
];
