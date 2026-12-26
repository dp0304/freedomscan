/**
 * Text layout for everything the studio draws: text layers, watermarks, page titles, composed pages.
 *
 * Text is measured and drawn at one reference size (`REF` px) under a scale transform. So lines
 * break at the same places, and every glyph sits at the same spot, on a phone preview and on a
 * 600 dpi page, in a page and in a worker.
 *
 *   const l = layoutText("自由掃描 Freedomscan", { font: "sans", size: 28, maxWidth: 400 });
 *   drawText(ctx, l, x, y, { color: "#101828" });   // x, y = top left of the block
 *
 * Lengths are in the caller's unit (page units, pixels, millimetres): the same unit as `size`.
 * Chinese is broken by kinsoku rules (no 「，」 at the start, no 「（」 at the end of a line), Latin
 * words stay whole, Han and Latin runs use their own fonts with a hair of space between them.
 */
import type { Ctx, FontKey, TextLayer } from "../types.ts";
import { isWide, roughWidth } from "./rough.ts";

/** Font size in px at which text is measured and drawn (then scaled). */
export const REF = 100;
export const DEFAULT_LINE_HEIGHT = 1.35;
/** Top of the em box above the baseline; the box is 1 em tall. Fixed, so all platforms agree. */
const ASCENT = 0.88;
/** Middle of the em box above the baseline. */
const MIDDLE = ASCENT - 0.5;
/** Gap between Han and Latin letters or digits (as CSS `text-autospace`), in em. */
const AUTOSPACE = 0.125;

// ---------------------------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------------------------

export type TextLang = "zh-Hant" | "zh-Hans" | "ja" | "ko";

/** Han stacks per script variant. Android has no named CJK families: the generic at the end finds Noto Sans / Serif CJK there. */
const HAN: Record<"sans" | "serif" | "kai" | "hand", Record<TextLang, string>> = {
  sans: {
    "zh-Hant": `"PingFang TC", "PingFang HK", "Microsoft JhengHei", "Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", "Heiti TC", sans-serif`,
    "zh-Hans": `"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "Heiti SC", sans-serif`,
    ja: `"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic UI", "Yu Gothic", Meiryo, "Noto Sans CJK JP", "Noto Sans JP", sans-serif`,
    ko: `"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR", sans-serif`,
  },
  serif: {
    "zh-Hant": `"Songti TC", "Noto Serif CJK TC", "Noto Serif TC", "Source Han Serif TC", PMingLiU, MingLiU, "LiSong Pro", serif`,
    "zh-Hans": `"Songti SC", STSong, "Noto Serif CJK SC", "Noto Serif SC", "Source Han Serif SC", SimSun, NSimSun, serif`,
    ja: `"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK JP", "Noto Serif JP", "MS PMincho", serif`,
    ko: `AppleMyungjo, "Nanum Myeongjo", Batang, "Noto Serif CJK KR", "Noto Serif KR", serif`,
  },
  kai: {
    "zh-Hant": `BiauKaiTC, BiauKai, "DFKai-SB", "Kaiti TC", "TW-Kai", STKaiti, KaiTi, "AR PL UKai TW"`,
    "zh-Hans": `"Kaiti SC", STKaiti, KaiTi, "AR PL UKai CN"`,
    ja: `"YuKyokasho Yoko", "UD Digi Kyokasho NK-R", "Klee One", "Kaiti TC"`,
    ko: `GungSeo, Gungsuh`,
  },
  hand: {
    "zh-Hant": `"HanziPen TC", "Hannotate TC", "Kaiti TC", BiauKaiTC, "DFKai-SB"`,
    "zh-Hans": `"HanziPen SC", "Hannotate SC", "Kaiti SC", KaiTi`,
    ja: `Klee, "Klee One", "YuKyokasho Yoko"`,
    ko: `"Nanum Pen Script", "Nanum Brush Script"`,
  },
};

/** Latin letters and digits. All of these have lining figures. */
const LATIN: Record<FontKey, string> = {
  sans: `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial`,
  serif: `"Times New Roman", "Noto Serif", Times`,
  mono: `ui-monospace, SFMono-Regular, Menlo, Consolas, "Roboto Mono", "Droid Sans Mono", "Noto Sans Mono", monospace`,
  kai: `"Times New Roman", "Noto Serif", Times`,
  // `casual` is Android's handwriting family (Coming Soon).
  hand: `"Bradley Hand", "Segoe Print", "Ink Free", casual, "Noteworthy", "Comic Sans MS"`,
};

function hanStack(font: FontKey, lang: TextLang): string {
  switch (font) {
    case "serif":
      return HAN.serif[lang];
    case "kai":
    case "hand":
      // No brush or pen style on Android: a serif is closer to it than a sans.
      return `${HAN[font][lang]}, ${HAN.serif[lang]}`;
    default:
      return HAN.sans[lang];
  }
}

const stacks = new Map<string, string>();
/** The CSS `font-family` list for a font key: `script` picks the Han or the Latin side first. */
export function fontStack(font: FontKey, script: "han" | "latin" = "latin", lang: TextLang = defaultLang): string {
  const key = `${font}/${script}/${lang}`;
  let s = stacks.get(key);
  if (!s) stacks.set(key, (s = script === "han" ? hanStack(font, lang) : `${LATIN[font]}, ${hanStack(font, lang)}`));
  return s;
}

/** Characters used in only one of the two Chinese scripts: tells which font variant a text wants. */
const HANS =
  "个们这来时说为国会对发经过还进问动现实开关见电车东门长书学习业产专严丰临丽举义乐买乱争亚亲从仅仓价众优传伤伦体侧债儿兰兴养军农决况净减凤击刘则刚创办务励劳势华协单卖卫厂厅历压参双变号叶听启员响图圆场坏块坚坛声处备够头夹夺奖妇妈孙宁宝审宽导寿将尔尘尝层岁岛师帐带帮广庆库应废异弃张弹归录当径总恋恶悬惊惯愿战户扩扫扬担拟择挂挤损换据摆断无旧显晋晒晓暂术机杀杂权条极构枪标栏树样档桥检楼欢欧残毕气汇汉汤沟泪洁浅测济浓涛润涨湾湿满滨灭灯灵灾炉点烟烦烧热爱爷牵犹独狭狮玛环疗盐监盖盘睁矿码砖确礼祸离种积称稳穷窃竞笔筑签简类粮纠红约级纪纯纲纳纵纷纸纹线练组细织终绍结绕绘给络绝统继绩续维绿缓编缘缩网罗罚罢职联聪肤肿胀胜胶脉脑脸脚腊节苏苹药虑虽蓝营虫补装观规视览觉触计订认讨让训议记讲许论设访证评识诉词译试诗诚话诞该详语误请诸读课谁调谅谈谋谓谢谱贝负财责贤败账货质贩贪购贯贴贵贷贸费贺资赋赏赔赖赛赞赠赢赵趋跃踪转轮软轻载较辅辆辈输辑边达迁迈运远违连迟适选递逻遗邓邮邻郑酱释针钟钢钱铁铃银销锁锋错键镇闪闭闲间闷闻阅阳阴阵阶际陆陈险随难雾静页顶项顺须顾顿预领频题颜额风飞饭饮饰饱饼馆马驱驶驾验骗骤鱼鲁鲜鸟鸡鸣麦齐齿龄龙";
const HANT =
  "個們這來時說為國會對發經過還進問動現實開關見電車東門長書學習業產專嚴豐臨麗舉義樂買亂爭雲亞親從僅倉價眾優傳傷倫體側債兒蘭興養軍農衝決況淨減幾鳳擊劉則剛創辦務勵勞勢華協單賣衛廠廳歷壓參雙變號葉聽啟員響圖圓場壞塊堅壇聲處備夠頭夾奪獎婦媽孫寧寶審寬導壽將爾塵嘗層歲島師帳帶幫廣慶庫應廢異棄張彈歸錄當徵徑總戀惡懸驚慣願戰戶擴掃揚擔擬擇掛擠損換據擺鬥斷無舊顯晉曬曉暫術機殺雜權條極構槍標欄樹樣檔橋檢樓歡歐殘畢氣匯漢湯溝淚潔淺測濟濃濤潤漲灣濕滿濱滅燈靈災爐點煙煩燒熱愛爺牽猶獨狹獅瑪環療鹽監蓋盤睜礦碼磚確禮禍離種積稱穩窮竊競筆築簽簡類糧糾紅約級紀純綱納縱紛紙紋線練組細織終紹結繞繪給絡絕統繼績續維綠緩編緣縮網羅罰罷職聯聰膚腫脹勝膠脈腦臉腳臘節蘇蘋藥慮雖藍營蟲補裝觀規視覽覺觸計訂認討讓訓議記講許論設訪證評識訴詞譯試詩誠話誕該詳語誤請諸讀課誰調諒談謀謂謝譜貝負財責賢敗賬貨質販貪購貫貼貴貸貿費賀資賦賞賠賴賽贊贈贏趙趨躍蹤轉輪軟輕載較輔輛輩輸輯邊達遷邁運遠違連遲適選遞邏遺鄧郵鄰鄭醬釋針鐘鋼錢鐵鈴銀銷鎖鋒錯鍵鎮閃閉閒間悶聞閱陽陰陣階際陸陳險隨難霧靜頁頂項順須顧頓預領頻題顏額風飛飯飲飾飽餅館馬驅駛駕驗騙驟魚魯鮮鳥雞鳴麥齊齒齡龍";
let hansSet: Set<string> | null = null;
let hantSet: Set<string> | null = null;

function systemLang(): TextLang {
  const nav = (globalThis as { navigator?: { language?: string } }).navigator;
  return langOf(nav?.language ?? "") ?? "zh-Hant";
}
function langOf(tag: string): TextLang | null {
  const t = tag.toLowerCase();
  if (t.startsWith("ja")) return "ja";
  if (t.startsWith("ko")) return "ko";
  if (/^zh\b.*(hans|cn|sg)/.test(t) || t === "zh") return "zh-Hans";
  if (t.startsWith("zh")) return "zh-Hant";
  return null;
}

let defaultLang: TextLang = systemLang();
/** Han variant for texts whose characters don't tell (default: the system language). */
export function setTextLang(tag: string): void {
  defaultLang = langOf(tag) ?? defaultLang;
}

/** The script variant a text is written in, from its characters. */
export function detectLang(text: string, fallback: TextLang = defaultLang): TextLang {
  hansSet ??= new Set(HANS);
  hantSet ??= new Set(HANT);
  let hans = 0;
  let hant = 0;
  let han = false;
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    if (c < 0x1100) continue;
    if ((c >= 0x3041 && c <= 0x30fa) || (c >= 0x31f0 && c <= 0x31ff)) return "ja";
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f)) return "ko";
    han = true;
    if (hansSet.has(ch)) hans++;
    else if (hantSet.has(ch)) hant++;
  }
  if (!han || hans === hant) return fallback;
  return hans > hant ? "zh-Hans" : "zh-Hant";
}

// ---------------------------------------------------------------------------------------------
// Measuring
// ---------------------------------------------------------------------------------------------

/** Measures `text` in a CSS font at `REF` px: advance, and how high its ink reaches above the baseline. */
export type Measurer = (text: string, font: string) => { width: number; ascent: number };

let measurer: Measurer | null = null;
/** Replace the measuring function (tests without a canvas); null = the platform's canvas. */
export function setMeasurer(fn: Measurer | null): void {
  measurer = fn;
  widths.clear();
  digitCache.clear();
  lowCache.clear();
}

function canvasMeasurer(): Measurer {
  type G = Ctx & { textRendering?: string };
  let g: G | null = null;
  try {
    if (typeof OffscreenCanvas !== "undefined") g = new OffscreenCanvas(1, 1).getContext("2d") as G | null;
    else if (typeof document !== "undefined") g = document.createElement("canvas").getContext("2d") as G | null;
  } catch {
    g = null;
  }
  if (!g) return approximateMeasurer;
  const ctx = g;
  setTextMode(ctx);
  let current = "";
  return (text, font) => {
    if (font !== current) {
      ctx.font = font;
      current = font;
    }
    const m = ctx.measureText(text);
    // Safari only reports the ink's height, so nothing here relies on its left and right edges.
    return { width: m.width, ascent: m.actualBoundingBoxAscent ?? 75 };
  };
}

/** Only used where there is no canvas (Node). */
export const approximateMeasurer: Measurer = (text) => ({ width: roughWidth(text) * REF, ascent: "，。、．".includes(text) ? 15 : 75 });

const widths = new Map<string, number>();
const measureFn = (): Measurer => (measurer ??= canvasMeasurer());

function widthOf(text: string, font: string): number {
  const key = `${font}\n${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    if (widths.size > 20000) widths.clear();
    w = measureFn()(text, font).width;
    widths.set(key, w);
  }
  return w;
}

/** Commas and stops sit in the bottom left of their box in Simplified and Japanese fonts, in the middle in Traditional ones. */
const lowCache = new Map<string, boolean>();
function sitsLow(s: string, font: string): boolean {
  const key = `${font}\n${s}`;
  let v = lowCache.get(key);
  if (v === undefined) lowCache.set(key, (v = measureFn()(s, font).ascent < REF * 0.3));
  return v;
}

/** Digit advance when the font's digits differ in width (then each is centred in a cell), else 0. */
const digitCache = new Map<string, number>();
function digitCell(font: string): number {
  let v = digitCache.get(font);
  if (v === undefined) {
    let min = Infinity;
    let max = 0;
    for (let d = 0; d < 10; d++) {
      const w = widthOf(String(d), font);
      min = Math.min(min, w);
      max = Math.max(max, w);
    }
    // "1" is narrower than the rest in proportional figures; take the common width.
    v = max - min > 0.5 ? widthOf("0", font) : 0;
    digitCache.set(font, v);
  }
  return v;
}

function setTextMode(ctx: Ctx): void {
  const c = ctx as Ctx & { textRendering?: string };
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.direction = "ltr";
  // Unhinted advances: the same widths at every scale (Chrome 99+; other engines do so anyway).
  if ("textRendering" in c) c.textRendering = "geometricPrecision";
}

// ---------------------------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------------------------

/** Symbols that sit between words like a Han character: arrows, circled numbers, shapes, emoji. */
function isSymbol(c: number): boolean {
  return (c >= 0x2190 && c <= 0x22ff) || (c >= 0x2300 && c <= 0x27bf) || (c >= 0x2900 && c <= 0x2bff) || (c >= 0x1f000 && c <= 0x1faff) || (c >= 0x2103 && c <= 0x2109) || (c >= 0xff61 && c <= 0xff9f);
}
const isHangul = (c: number): boolean => (c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f);
/** Ideographs and kana: text proper, as opposed to punctuation. */
function isIdeo(c: number): boolean {
  return (c >= 0x3400 && c <= 0x4dbf) || (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3041 && c <= 0x30fa) || (c >= 0x3105 && c <= 0x312f) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0x20000 && c <= 0x3ffff) || c === 0x3005 || c === 0x3007;
}
const isRtl = (text: string): boolean => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text);

/** Never at the end of a line. */
const OPEN = new Set("([{「『《〈【〖〔（［｛｟〝“‘￥＄￡＃＠$¥€£#");
/** Never at the start of a line: closing marks, small kana, iteration and length marks, units. */
const CLOSE = new Set(")]}」』》〉】〗〕）］｝｠〞〟”’，。、；：！？．,.;:!?…‥·‧・﹑﹐﹒％‰℃℉°%～〜々〻ーゝゞヽヾぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶㇰㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾㇿ");
/** Same marks in both scripts: their font follows the neighbours. */
const AMBIGUOUS = new Set("“”‘’—–―…‥·‧°×÷±");
/** Drawn as one piece when repeated: ——, ……. */
const PAIRED = new Set("—―…‥─");
/** Left half of the em box is empty. */
const BLANK_LEFT = new Set("「『《〈【〖〔（［｛｟");
/** Right half is empty. */
const BLANK_RIGHT = new Set("」』》〉】〗〕）］｝｠");
/** Where these move from the bottom left to the top right corner in vertical text, in em. */
const STOP_SHIFT: Record<string, [number, number]> = { "，": [0.49, -0.74], "。": [0.5, -0.62], "、": [0.56, -0.56], "．": [0.5, -0.62] };
/** Turned 90° in vertical text. */
const TURNED = new Set("「」『』《》〈〉【】〖〗〔〕（）［］｛｝｟｠“”‘’—―–…‥─～〜ー｜＿＝－：；");

const SIMPLE = /^[\u0000-\u02ff\u2000-\u200c\u200e-\u2027\u2030-\u20cf\u2100-\u2bff\u3000-\u3029\u3030-\u3098\u309b-\ud7a3\uf900-\ufaff\ufe10-\ufe1f\ufe30-\ufefe\uff00-\uffef]*$/;
let segmenter: { segment(s: string): Iterable<{ segment: string }> } | null | undefined;
/** User-perceived characters. */
export function splitClusters(text: string): string[] {
  if (SIMPLE.test(text)) return text.split("");
  if (segmenter === undefined) {
    const I = Intl as unknown as { Segmenter?: new (l?: string, o?: object) => { segment(s: string): Iterable<{ segment: string }> } };
    segmenter = I.Segmenter ? new I.Segmenter(undefined, { granularity: "grapheme" }) : null;
  }
  if (segmenter) return Array.from(segmenter.segment(text), (s) => s.segment);
  const out: string[] = [];
  let join = false;
  for (const ch of text) {
    const c = ch.codePointAt(0) as number;
    const mark = c === 0x200d || (c >= 0xfe00 && c <= 0xfe0f) || (c >= 0x1f3fb && c <= 0x1f3ff) || /\p{M}/u.test(ch);
    if (out.length > 0 && (mark || join)) out[out.length - 1] += ch;
    else out.push(ch);
    join = c === 0x200d;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Atoms: what never breaks inside
// ---------------------------------------------------------------------------------------------

interface Atom {
  s: string;
  /** Offset in the source. */
  at: number;
  space: boolean;
  /** 0 Latin stack, 1 Han stack. */
  han: 0 | 1;
  ideo: boolean;
  /** Letters or digits next to Han get a hair of space. */
  word: boolean;
  /** A line may break before this atom. */
  brk: boolean;
  /** Advance along the line at `REF`. */
  w: number;
  /** Ink offset inside the advance (tabular digits, form cells). */
  dx: number;
  /** Vertical text only: 1 upright in an em cell, 2 turned, 3 short number set upright. */
  mode: 0 | 1 | 2 | 3;
}

interface Fonts {
  latin: string;
  han: string;
}

interface Resolved {
  fonts: Fonts;
  lang: TextLang;
  vertical: boolean;
  spacing: number;
  autospace: boolean;
  tabular: boolean;
  pitch: number;
}

const fontOf = (a: Atom, r: Resolved): string => (a.han ? r.fonts.han : r.fonts.latin);

function atomize(text: string, at0: number, r: Resolved): Atom[] {
  const cl = splitClusters(text);
  const atoms: Atom[] = [];
  const code = cl.map((s) => s.codePointAt(0) as number);
  const hanAt = (i: number): boolean => i >= 0 && i < cl.length && (isWide(code[i] as number) || isSymbol(code[i] as number)) && !AMBIGUOUS.has(cl[i] as string);
  /** Nearest neighbour that is not an ambiguous mark. */
  const near = (i: number, step: number): boolean => {
    let j = i + step;
    while (j >= 0 && j < cl.length && AMBIGUOUS.has(cl[j] as string)) j += step;
    return hanAt(j);
  };

  let at = at0;
  let prev = "";
  let wasSpace = false;
  let zeroWidth = false;
  /** Start a new atom, or add to the last one when `join`. */
  const push = (s: string, han: 0 | 1, o: { join?: boolean; ideo?: boolean; word?: boolean; space?: boolean; brk?: boolean }) => {
    const last = atoms[atoms.length - 1];
    if (o.join && last && last.han === han) {
      last.s += s;
      last.word ||= o.word ?? false;
    } else atoms.push({ s, at, han, space: o.space ?? false, ideo: o.ideo ?? false, word: o.word ?? false, brk: o.brk ?? false, w: 0, dx: 0, mode: 0 });
  };

  for (let i = 0; i < cl.length; i++) {
    const s = cl[i] as string;
    const c = code[i] as number;
    if (s === "\u200b") {
      zeroWidth = true;
      at += s.length;
      continue;
    }
    if (s === " " || s === "\t" || s === "\u3000") {
      push(s === "\t" ? "    " : s, s === "\u3000" ? 1 : 0, { join: wasSpace && s !== "\u3000", space: true });
      wasSpace = true;
      prev = s;
      at += s.length;
      continue;
    }
    const first = atoms.length === 0;
    const afterSpace = wasSpace || zeroWidth;
    wasSpace = false;
    zeroWidth = false;
    const ambiguous = AMBIGUOUS.has(s);
    const wide = ambiguous ? near(i, -1) || near(i, 1) : isWide(c) || isSymbol(c);
    const noStart = CLOSE.has(s);
    const afterOpen = OPEN.has(prev);

    if (wide) {
      if (PAIRED.has(s) && s === prev && atoms.length > 0) push(s, 1, { join: true });
      else push(s, 1, { ideo: isIdeo(c), brk: !first && !noStart && (!afterOpen || afterSpace) });
    } else {
      const hangul = isHangul(c);
      const letter = /[\p{L}\p{N}]/u.test(s);
      const han: 0 | 1 = hangul ? 1 : 0;
      const before = atoms[atoms.length - 1];
      const inWord = before !== undefined && !before.space && !afterSpace && !(before.han === 1 && !isHangul(before.s.codePointAt(0) as number));
      // Long words may break after a hyphen or slash when letters follow: "Wi-Fi", "https://a/b".
      const soft = inWord && letter && !/\d/.test(s) && /[-/\u2010\u2013?&=_]/.test(prev) && (before as Atom).s.length > 2;
      push(s, han, { join: inWord && !soft, word: letter, brk: !first && (soft || (!inWord && !(noStart && !afterSpace) && !(afterOpen && !afterSpace))) });
    }
    prev = s;
    at += s.length;
  }
  return measureAtoms(atoms, r);
}

/** Split an atom into characters whose advances add up to the kerned width of the whole. */
function explode(a: Atom, r: Resolved): Atom[] {
  const cl = splitClusters(a.s);
  const font = fontOf(a, r);
  if (cl.length < 2) {
    a.w = widthOf(a.s, font);
    return [a];
  }
  let done = "";
  let before = 0;
  let at = a.at;
  return cl.map((s, i) => {
    done += s;
    const w = widthOf(done, font);
    const out: Atom = { ...a, s, at, brk: i === 0 ? a.brk : false, w: w - before, dx: 0 };
    before = w;
    at += s.length;
    return out;
  });
}

function measureAtoms(atoms: Atom[], r: Resolved): Atom[] {
  const out: Atom[] = [];
  const digits = r.tabular ? digitCell(r.fonts.latin) : 0;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i] as Atom;
    const font = fontOf(a, r);
    if (r.vertical && !a.space) {
      const n = splitClusters(a.s).length;
      const upright = a.han ? !TURNED.has(a.s[0] as string) : n === 1 || (n === 2 && /^\d+$/.test(a.s));
      if (upright && n > 1 && a.han) {
        // A Korean word: one syllable under the other.
        for (const p of explode(a, r)) out.push({ ...p, w: REF, mode: 1 });
        continue;
      }
      a.mode = upright ? (n > 1 ? 3 : 1) : 2;
      a.w = upright ? REF : widthOf(a.s, font);
      // Colons stay upright in Traditional and Japanese typesetting, where they are centred.
      if ((a.s === "：" || a.s === "；") && r.lang !== "ja") {
        a.mode = 1;
        a.w = REF;
      }
      out.push(a);
      continue;
    }
    if (a.space) {
      a.w = widthOf(a.s, font);
      out.push(a);
      continue;
    }
    // Digits whose widths differ get equal cells, so numbers line up and don't jump.
    if (digits > 0 && !a.han && /\d/.test(a.s)) {
      for (const p of explode(a, r)) {
        if (/^\d$/.test(p.s)) {
          const own = widthOf(p.s, font);
          p.w = digits;
          p.dx = (digits - own) / 2;
        }
        out.push(p);
      }
      continue;
    }
    if (r.spacing !== 0 && !PAIRED.has(a.s[0] as string)) out.push(...explode(a, r));
    else {
      a.w = widthOf(a.s, font);
      out.push(a);
    }
  }
  return out;
}

/** Space between two neighbours on a line, at `REF`. */
function gapBetween(a: Atom, b: Atom, r: Resolved): number {
  let g = r.spacing;
  if (a.space || b.space) return g;
  if (r.autospace && ((a.ideo && b.word && !b.han) || (b.ideo && a.word && !a.han))) g += AUTOSPACE * REF;
  // Two marks in a row: drop one of the two empty halves between them.
  if (a.han && b.han && a.s.length === 1 && b.s.length === 1) {
    const stopA = a.s in STOP_SHIFT;
    const ra = BLANK_RIGHT.has(a.s) || (stopA && sitsLow(a.s, r.fonts.han));
    const lb = BLANK_LEFT.has(b.s);
    const rb = BLANK_RIGHT.has(b.s) || b.s in STOP_SHIFT;
    if ((ra && (lb || rb)) || (BLANK_LEFT.has(a.s) && lb)) g -= REF / 2;
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------------

export interface TextSpec {
  font: FontKey;
  /** Letter height (em). */
  size: number;
  weight?: 400 | 500 | 600 | 700;
  italic?: boolean;
  /** Multiple of `size`, default 1.35. */
  lineHeight?: number;
  /** Extra space between characters, in em. */
  letterSpacing?: number;
  align?: "left" | "center" | "right" | "justify";
  /** Top to bottom, columns right to left. */
  vertical?: boolean;
  /** Longest line (column, when vertical); no limit: only "\n" breaks. */
  maxWidth?: number;
  /** Lines beyond this are cut and the last one ends in "…". */
  maxLines?: number;
  /** Fixed advance per character, each centred in it: form boxes. */
  pitch?: number;
  /** Equal width for all digits. Default true. */
  tabular?: boolean;
  /** Small gap between Han and Latin. Default true. */
  autospace?: boolean;
  /** Han font variant; default: from the characters, then the system language. */
  lang?: TextLang;
}

export interface TextRun {
  text: string;
  /** CSS font at `REF` px. */
  font: string;
  /** Baseline start in the block's coordinates. Turned runs: point on the column's centre line. */
  x: number;
  y: number;
  /** 90° clockwise (vertical text). */
  turned?: boolean;
  /** Horizontal squeeze (two digits in one cell). */
  squeeze?: number;
}

export interface TextLine {
  /** Characters of the source shown on this line (without the space that was dropped at its end). */
  start: number;
  end: number;
  /** Start and length along the line direction. */
  x: number;
  width: number;
  /** Baseline (horizontal) or centre line (vertical) across it. */
  baseline: number;
  runs: TextRun[];
  /** Contains Han characters (underline and strike sit lower and higher). */
  han: boolean;
}

export interface TextLayout {
  size: number;
  /** Size of the block: `maxWidth` when given, else the longest line. */
  width: number;
  height: number;
  /** The longest line, whatever `maxWidth` is. */
  natural: number;
  lineHeight: number;
  vertical: boolean;
  lines: TextLine[];
  /** Text was cut by `maxLines`. */
  cut: boolean;
}

function resolve(text: string, s: TextSpec): Resolved {
  const lang = s.lang ?? detectLang(text);
  const head = `${s.italic ? "italic " : ""}${s.weight ?? 400} ${REF}px `;
  return {
    lang,
    fonts: { latin: head + fontStack(s.font, "latin", lang), han: head + fontStack(s.font, "han", lang) },
    vertical: s.vertical === true,
    spacing: (s.letterSpacing ?? 0) * REF,
    autospace: s.autospace !== false,
    tabular: s.tabular !== false && s.font !== "mono",
    pitch: s.pitch ? (s.pitch / s.size) * REF : 0,
  };
}

interface RawLine {
  atoms: Atom[];
  /** Ends with "\n" or the text (not justified). */
  last: boolean;
}

const EPS = 0.4;

function fill(atoms: Atom[], limit: number, r: Resolved): RawLine[] {
  const lines: RawLine[] = [];
  let line: Atom[] = [];
  let w = 0;
  const flush = (last: boolean) => {
    lines.push({ atoms: line, last });
    line = [];
    w = 0;
  };
  let i = 0;
  while (i < atoms.length) {
    let j = i + 1;
    // A unit ends before the next allowed break, or after a space.
    while (j < atoms.length && !(atoms[j] as Atom).brk && !((atoms[j - 1] as Atom).space && !(atoms[j] as Atom).space)) j++;
    let core = 0;
    let full = 0;
    for (let k = i; k < j; k++) {
      const a = atoms[k] as Atom;
      if (k > i) full += gapBetween(atoms[k - 1] as Atom, a, r);
      full += a.w;
      if (!a.space) core = full;
    }
    const prev = line[line.length - 1];
    const lead = prev ? gapBetween(prev, atoms[i] as Atom, r) : 0;
    if (w + lead + core <= limit + EPS) {
      for (let k = i; k < j; k++) line.push(atoms[k] as Atom);
      w += lead + full;
      i = j;
      continue;
    }
    if (line.some((a) => !a.space)) {
      flush(false);
      continue;
    }
    // One piece longer than the line: break it anywhere, at least one character per line.
    const parts: Atom[] = [];
    for (let k = i; k < j; k++) {
      const a = atoms[k] as Atom;
      if (a.space || a.mode === 3) parts.push(a);
      else parts.push(...(a.dx || splitClusters(a.s).length < 2 ? [a] : explode(a, r)));
    }
    for (const a of parts) {
      const p = line[line.length - 1];
      const g = p ? gapBetween(p, a, r) : 0;
      if (!a.space && line.some((x) => !x.space) && w + g + a.w > limit + EPS) {
        flush(false);
        w = a.w;
      } else w += g + a.w;
      line.push(a);
    }
    i = j;
  }
  flush(true);
  return lines;
}

function trimEnd(atoms: Atom[]): Atom[] {
  let n = atoms.length;
  while (n > 0 && (atoms[n - 1] as Atom).space) n--;
  return n === atoms.length ? atoms : atoms.slice(0, n);
}

function lineWidth(atoms: Atom[], r: Resolved): number {
  let w = 0;
  for (let i = 0; i < atoms.length; i++) {
    if (i > 0) w += gapBetween(atoms[i - 1] as Atom, atoms[i] as Atom, r);
    w += (atoms[i] as Atom).w;
  }
  return w;
}

export function layoutText(text: string, spec: TextSpec): TextLayout {
  const r = resolve(text, spec);
  const k = spec.size / REF;
  const limit = spec.maxWidth === undefined ? Infinity : Math.max(1, spec.maxWidth / k);
  const lh = (spec.lineHeight ?? DEFAULT_LINE_HEIGHT) * REF;

  let raw: RawLine[] = [];
  let at = 0;
  for (const p of text.split("\n")) {
    const para = p.endsWith("\r") ? p.slice(0, -1) : p;
    if (r.pitch > 0) raw.push({ atoms: cells(para, at, r), last: true });
    else if (isRtl(para)) raw.push({ atoms: rtlAtoms(para, at, r), last: true });
    else raw.push(...fill(atomize(para, at, r), limit, r));
    at += p.length + 1;
  }

  let cut = false;
  if (spec.maxLines !== undefined && raw.length > spec.maxLines) {
    cut = true;
    raw = raw.slice(0, Math.max(1, spec.maxLines));
    const last = raw[raw.length - 1] as RawLine;
    last.atoms = ellipsize(last.atoms, limit, r);
    last.last = true;
  }

  const widthsOf = raw.map((l) => {
    l.atoms = r.pitch > 0 ? l.atoms : trimEnd(l.atoms);
    return lineWidth(l.atoms, r);
  });
  const natural = widthsOf.reduce((a, b) => Math.max(a, b), 0);
  const along = spec.maxWidth === undefined ? natural : limit;
  const across = lh * raw.length;

  const lines = raw.map((l, i): TextLine => {
    const free = along - (widthsOf[i] as number);
    let stretch = 0;
    let gaps = 0;
    if (spec.align === "justify" && !l.last && free > 0) {
      for (let j = 1; j < l.atoms.length; j++) if (stretches(l.atoms[j - 1] as Atom, l.atoms[j] as Atom)) gaps++;
      // A line that is much too short (long word on the next one) looks better ragged.
      if (gaps > 0 && free / gaps < REF * 0.6) stretch = free / gaps;
    }
    const x0 = spec.align === "center" ? free / 2 : spec.align === "right" ? free : 0;
    const base = r.vertical ? across - lh * (i + 0.5) : lh * i + (lh - REF) / 2 + ASCENT * REF;
    const first = l.atoms[0];
    const end = l.atoms[l.atoms.length - 1];
    return {
      start: first?.at ?? 0,
      end: end ? end.at + end.s.length : (first?.at ?? 0),
      x: x0 * k,
      width: ((widthsOf[i] as number) + stretch * gaps) * k,
      baseline: base * k,
      runs: runsOf(l.atoms, x0, base, stretch, r, k),
      han: l.atoms.some((a) => a.han === 1),
    };
  });

  return {
    size: spec.size,
    width: (r.vertical ? across : along) * k,
    height: (r.vertical ? along : across) * k,
    natural: natural * k,
    lineHeight: lh * k,
    vertical: r.vertical,
    lines,
    cut,
  };
}

/** Where justified lines may grow: at spaces and between Han characters. */
const stretches = (a: Atom, b: Atom): boolean => b.space || (!a.space && (a.han === 1 || b.han === 1));

/** One character per form box. */
function cells(text: string, at0: number, r: Resolved): Atom[] {
  let at = at0;
  return splitClusters(text).map((s) => {
    const c = s.codePointAt(0) as number;
    const han: 0 | 1 = isWide(c) || isSymbol(c) || isHangul(c) ? 1 : 0;
    const own = widthOf(s, han ? r.fonts.han : r.fonts.latin);
    const a: Atom = { s, at, han, space: s === " ", ideo: false, word: false, brk: false, w: r.pitch, dx: r.vertical ? 0 : (r.pitch - own) / 2, mode: r.vertical ? 1 : 0 };
    at += s.length;
    return a;
  });
}

/** Right-to-left scripts are shaped by the browser as one piece per line. */
function rtlAtoms(text: string, at: number, r: Resolved): Atom[] {
  return [{ s: text, at, han: 0, space: false, ideo: false, word: true, brk: false, w: widthOf(text, r.fonts.latin), dx: 0, mode: r.vertical ? 2 : 0 }];
}

function ellipsize(atoms: Atom[], limit: number, r: Resolved): Atom[] {
  const han = [...atoms].reverse().find((a) => !a.space)?.han ?? 0;
  const dots: Atom = { s: "…", at: 0, han, space: false, ideo: false, word: false, brk: false, w: widthOf("…", han ? r.fonts.han : r.fonts.latin), dx: 0, mode: r.vertical ? 2 : 0 };
  let list = trimEnd(atoms).flatMap((a) => (a.dx || a.space || a.mode === 3 || splitClusters(a.s).length < 2 ? [a] : explode(a, r)));
  while (list.length > 0 && lineWidth([...list, dots], r) > limit + EPS) list = trimEnd(list.slice(0, -1));
  // No comma or stop right before the dots.
  while (list.length > 1 && /^[，。、；：,.;:]$/.test((list[list.length - 1] as Atom).s)) list = trimEnd(list.slice(0, -1));
  const last = list[list.length - 1];
  dots.at = last ? last.at + last.s.length - 1 : 0;
  return [...list, dots];
}

function runsOf(atoms: Atom[], x0: number, base: number, stretch: number, r: Resolved, k: number): TextRun[] {
  const runs: TextRun[] = [];
  let pos = x0;
  /** The last run may take one more character. */
  let open = false;
  for (let i = 0; i < atoms.length; i++) {
    const a = atoms[i] as Atom;
    let g = 0;
    if (i > 0) {
      const p = atoms[i - 1] as Atom;
      g = gapBetween(p, a, r) + (stretch > 0 && stretches(p, a) ? stretch : 0);
      pos += g;
    }
    const font = fontOf(a, r);
    if (a.space) {
      open = false;
    } else if (r.vertical) {
      if (a.mode === 2) runs.push({ text: a.s, font, x: base * k, y: pos * k, turned: true });
      else {
        const own = widthOf(a.s, font);
        const squeeze = a.mode === 3 && own > REF ? REF / own : 1;
        const shift = STOP_SHIFT[a.s];
        const [dx, dy] = shift && sitsLow(a.s, font) ? shift : [0, 0];
        const cell = (a.w - REF) / 2;
        runs.push({ text: a.s, font, x: (base - (own * squeeze) / 2 + dx * REF) * k, y: (pos + cell + (ASCENT + dy) * REF) * k, ...(squeeze < 1 ? { squeeze } : {}) });
      }
    } else {
      const last = runs[runs.length - 1];
      // Plain Han characters are one em each: draw a stretch of them with one call.
      const plain = a.ideo && a.dx === 0 && Math.abs(a.w - REF) < 0.01;
      if (open && plain && g === 0 && last && last.font === font) last.text += a.s;
      else runs.push({ text: a.s, font, x: (pos + a.dx) * k, y: base * k });
      open = plain;
    }
    pos += a.w;
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------

export interface TextPaint {
  color: string;
  underline?: boolean;
  strike?: boolean;
  /** Halo that keeps text readable on a photo; `width` in the text's unit. */
  outline?: { color: string; width: number };
}

/** Draw a layout with its top left corner at `x`, `y` of the current transform. */
export function drawText(ctx: Ctx, l: TextLayout, x: number, y: number, paint: TextPaint): void {
  const k = l.size / REF;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  setTextMode(ctx);
  ctx.fillStyle = paint.color;
  if (paint.outline) {
    ctx.strokeStyle = paint.outline.color;
    ctx.lineWidth = (paint.outline.width * 2) / k;
    ctx.lineJoin = "round";
    eachRun(ctx, l, k, (t, tx, ty) => ctx.strokeText(t, tx, ty));
  }
  eachRun(ctx, l, k, (t, tx, ty) => ctx.fillText(t, tx, ty));
  if (paint.underline || paint.strike) {
    const thick = REF * 0.06;
    for (const line of l.lines) {
      if (line.width <= 0) continue;
      const from = line.x / k;
      const len = line.width / k;
      const b = line.baseline / k;
      if (l.vertical) {
        // Beside the column: on its left, as in Chinese books.
        if (paint.underline) ctx.fillRect(b - REF * 0.62 - thick, from, thick, len);
        if (paint.strike) ctx.fillRect(b - thick / 2, from, thick, len);
      } else {
        if (paint.underline) ctx.fillRect(from, b + REF * (line.han ? 0.15 : 0.12), len, thick);
        if (paint.strike) ctx.fillRect(from, b - REF * (line.han ? MIDDLE : 0.28) - thick / 2, len, thick);
      }
    }
  }
  ctx.restore();
}

function eachRun(ctx: Ctx, l: TextLayout, k: number, draw: (text: string, x: number, y: number) => void): void {
  let font = "";
  for (const line of l.lines) {
    for (const run of line.runs) {
      if (run.font !== font) ctx.font = font = run.font;
      if (run.turned) {
        ctx.save();
        ctx.translate(run.x / k, run.y / k);
        ctx.rotate(Math.PI / 2);
        draw(run.text, 0, MIDDLE * REF);
        ctx.restore();
      } else if (run.squeeze) {
        ctx.save();
        ctx.translate(run.x / k, run.y / k);
        ctx.scale(run.squeeze, 1);
        draw(run.text, 0, 0);
        ctx.restore();
      } else draw(run.text, run.x / k, run.y / k);
    }
  }
}

/** Largest size (down to `min`) at which `text` fits a box; for lines that replace printed text and for labels. */
export function fitTextSize(text: string, spec: Omit<TextSpec, "maxWidth">, width: number, height: number, min = 1): number {
  let lo = min;
  let hi = Math.max(min, spec.size);
  const fits = (size: number): boolean => {
    const l = layoutText(text, { ...spec, size, maxWidth: spec.vertical ? height : width });
    return !l.cut && l.width <= width + 0.01 && l.height <= height + 0.01 && l.natural <= (spec.vertical ? height : width) + 0.01;
  };
  if (fits(hi)) return hi;
  for (let i = 0; i < 18 && hi - lo > 0.05; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------------------------------------
// Text layers
// ---------------------------------------------------------------------------------------------

/** What of a text layer decides its size. */
export type TextShape = Pick<TextLayer, "text" | "font" | "size" | "weight" | "align"> & Partial<Pick<TextLayer, "role" | "italic" | "lineHeight" | "letterSpacing" | "vertical" | "wrap" | "w" | "h">>;

/** Form cells are at least this wide, in em. */
const CELL = 1;

export function specOf(l: TextShape): TextSpec {
  const wrapAt = l.vertical ? l.h : l.w;
  return {
    font: l.font,
    size: l.size,
    weight: l.weight,
    align: l.align,
    ...(l.italic ? { italic: true } : {}),
    ...(l.lineHeight ? { lineHeight: l.lineHeight } : {}),
    ...(l.role === "cell" ? { pitch: l.size * (CELL + Math.max(-0.6, l.letterSpacing ?? 0)) } : l.letterSpacing ? { letterSpacing: l.letterSpacing } : {}),
    ...(l.vertical ? { vertical: true } : {}),
    ...(l.wrap && l.role !== "cell" && wrapAt ? { maxWidth: wrapAt } : {}),
  };
}

const laid = new WeakMap<object, TextLayout>();
/** Layout of a text layer. Layers are treated as immutable: the result is kept per object. */
export function layoutLayer(l: TextShape): TextLayout {
  let v = laid.get(l);
  if (!v) laid.set(l, (v = layoutText(l.text, specOf(l))));
  return v;
}

/** Size of the box a text layer needs, in the unit of `size`. */
export function measureText(l: TextShape): { w: number; h: number } {
  const t = layoutLayer(l);
  // An empty layer keeps a caret-sized box, so it can still be seen and grabbed.
  return { w: Math.max(t.width, l.size * 0.5), h: Math.max(t.height, l.size * 0.5) };
}

/**
 * The layer with `w` and `h` that fit its text. The edge the text is aligned to stays where it is
 * (top left for left-aligned text), also when the layer is rotated. The painter and the stage apply
 * this to every text layer, so the app may change `text`, `size` or `font` and leave the box alone.
 */
export function settleText(l: TextLayer): TextLayer {
  const { w, h } = measureText(l);
  if (Math.abs(w - l.w) < 0.05 && Math.abs(h - l.h) < 0.05) return l;
  const ax = l.vertical ? 1 : l.align === "left" ? -1 : l.align === "right" ? 1 : 0;
  const ay = l.vertical ? (l.align === "left" ? -1 : l.align === "right" ? 1 : 0) : -1;
  const dx = (ax * (l.w - w)) / 2;
  const dy = (ay * (l.h - h)) / 2;
  const a = (l.rotation * Math.PI) / 180;
  const out: TextLayer = { ...l, w, h, cx: l.cx + dx * Math.cos(a) - dy * Math.sin(a), cy: l.cy + dx * Math.sin(a) + dy * Math.cos(a) };
  // Same text, same wrap width: keep the layout.
  const t = laid.get(l);
  if (t) laid.set(out, t);
  return out;
}
