/** Which Chinese script a text is in, and single characters turned into the other one. */
import { MORE_PAIRS } from "../util/han-pairs.ts";
import { hanFoldChar, hanKey, isTraditionalOnly } from "../util/hanfold.ts";
import { isHan, scriptCounts } from "../util/text.ts";

/**
 * Simplified forms that are ordinary characters of Traditional Chinese too, so they say nothing
 * about the script: 漏斗, 伙食, 借款, 布料, 宿舍, 周杰倫 …
 */
const ALSO_TRADITIONAL = new Set(
  "吊泛凶污占布恤姐佛升系局克奸尸泄杯仿幸具炮秘托回只斗干念昆卷挂采舍杆球弦扎唇扣家杰吃涌酸困注周堤佣戮冢彷栗榨准琅捆里夸交游仆雇伙殷折杠彩台席搜制志狸挽征戚欲扑捻梁谷范致卜虱蜷腌焊刮余朴磷焰御筑表沾肴哄浚了姜剩丑板喂向沈愈借荐松冬咽痴帘檐薯胡娘症噪咸面出藤辟岩晒才霉郁吁券岳麻" +
    "合蒙泪烟温踪峰群床雕厘秆它决况凉减凑",
);
/** Traditional characters that Simplified Chinese keeps: 著作, 慰藉, 姓鍾. */
const ALSO_SIMPLIFIED = new Set("著藉夥鍾噁".split(""));

type Choice = [usual: string, ...others: [form: string, next: string][]];
/** Simplified characters with more than one Traditional form: the usual one, then the others with the characters they stand next to. */
const CHOICES: Record<string, Choice> = {
  发: ["發", ["髮", "頭头理白長长短燙烫剪染毛美洗護护"]],
  历: ["歷", ["曆", "日農农國国西陰阴陽阳月年掛挂"]],
  汇: ["匯", ["彙", "詞词字報报編编總总整語语"]],
  复: ["復", ["複", "雜杂製制印合數数習习利查"], ["覆", "答回"]],
  签: ["簽", ["籤", "標标書书抽竹牙"]],
  尽: ["盡", ["儘", "管量快早可"]],
  获: ["獲", ["穫", "收"]],
  脏: ["髒", ["臟", "心內内肝腎肾器脾肺"]],
  并: ["並", ["併", "合購购吞案"]],
  钟: ["鐘", ["鍾", "情愛爱"]],
  团: ["團", ["糰", "飯饭"]],
  饥: ["飢", ["饑", "荒"]],
  须: ["須", ["鬚", "鬍胡"]],
  冲: ["衝", ["沖", "洗水泡銷销"]],
  坛: ["壇", ["罈", "酒"]],
  别: ["別", ["彆", "扭"]],
  当: ["當", ["噹", "叮"]],
  尝: ["嘗", ["嚐", "品"]],
  赞: ["贊", ["讚", "稱称美"]],
  卤: ["滷", ["鹵", "素"]],
  纤: ["纖", ["縴", "拉"]],
  账: ["帳"],
  证: ["證"],
  构: ["構"],
  毁: ["毀"],
  湿: ["濕"],
  炼: ["煉"],
  线: ["線"],
  墙: ["牆"],
  鸡: ["雞"],
  锈: ["鏽"],
  鉴: ["鑑"],
  艳: ["艷"],
  枪: ["槍"],
  迹: ["跡"],
  铲: ["鏟"],
  闲: ["閒"],
  凄: ["淒"],
  众: ["眾"],
  勋: ["勳"],
  弥: ["彌"],
  荡: ["蕩"],
  锤: ["錘"],
  哗: ["嘩"],
  叹: ["嘆"],
  划: ["劃"],
  后: ["後"],
  云: ["雲"],
  几: ["幾"],
  据: ["據"],
  儿: ["兒"],
  愿: ["願"],
  坏: ["壞"],
  听: ["聽"],
  虫: ["蟲"],
  丰: ["豐"],
  于: ["於"],
  么: ["麼"],
};
/** Places where the "simplified" character is right in Traditional text. */
const RIGHT: Record<string, RegExp> = { 后: /[皇太王母]后|后[妃土]/, 云: /云云|人云|亦云|古云/, 几: /[茶案]几/, 据: /拮据/, 划: /划[船算槳水]/, 丰: /丰[采姿韻神子]/ };
/** 于 is also a surname, 么 also the youngest child (老么): only after these. */
const ONLY_AFTER: Record<string, string> = { 于: "位屬属由對对至關关等大小高低終终鑒鉴在", 么: "什怎那這这多甚" };

let forward: Map<string, string> | null = null;
/** Traditional → Simplified, also for the characters core's search table does not have. */
function fold(c: string): string {
  if (!forward) {
    forward = new Map();
    for (let i = 0; i < MORE_PAIRS.length; i += 2) forward.set(MORE_PAIRS[i]!, MORE_PAIRS[i + 1]!);
  }
  return forward.get(c) ?? hanFoldChar(c);
}

let reverse: Map<string, string> | null = null;
function table(): Map<string, string> {
  if (reverse) return reverse;
  reverse = new Map();
  fold("");
  const add = (t: string, s: string): void => {
    if (!reverse!.has(s) && !ALSO_TRADITIONAL.has(s)) reverse!.set(s, t);
  };
  for (let cp = 0x4e00; cp <= 0x9fff; cp++) if (isTraditionalOnly(cp)) add(String.fromCharCode(cp), hanFoldChar(String.fromCharCode(cp)));
  for (const [t, s] of forward!) add(t, s);
  for (const s of Object.keys(CHOICES)) reverse.set(s, CHOICES[s]![0]);
  return reverse;
}

/** Best Traditional form of `text[i]` and other possible ones; null when the character is fine as it is. */
export function toTraditional(text: string, i: number): { best: string; others: string[] } | null {
  const c = text[i]!;
  const usual = table().get(c);
  if (!usual) return null;
  const around = text.slice(Math.max(0, i - 1), i + 2);
  if (RIGHT[c]?.test(around) || (ONLY_AFTER[c] !== undefined && !(i > 0 && ONLY_AFTER[c]!.includes(text[i - 1]!)))) return null;
  const others = (CHOICES[c]?.slice(1) ?? []) as [string, string][];
  const by = others.find(([, next]) => next.includes(text[i - 1] ?? "\n") || next.includes(text[i + 1] ?? "\n"));
  const best = by?.[0] ?? usual;
  return { best, others: [usual, ...others.map(([f]) => f)].filter((x) => x !== best) };
}

/** Simplified form of `text[i]`; null when the character is fine as it is. */
export function toSimplified(text: string, i: number): string | null {
  const c = text[i]!;
  if (ALSO_SIMPLIFIED.has(c)) return null;
  if (c === "乾" && /乾[隆坤]/.test(text.slice(i, i + 2))) return null;
  if (c === "瞭" && text[i + 1] === "望") return null;
  if (c === "帳" && /[篷蓬幕子]/.test(text[i + 1] ?? "")) return "帐";
  const s = fold(c);
  return s === c ? null : s;
}

/** Names and words converted, not whole texts. */
export const traditional = (s: string): string => Array.from({ length: s.length }, (_, i) => toTraditional(s, i)?.best ?? s[i]!).join("");
export const simplified = (s: string): string => Array.from({ length: s.length }, (_, i) => toSimplified(s, i) ?? s[i]!).join("");
/** For comparing only: the same key for both scripts. */
export const scriptKey = hanKey;

export type Script = "hant" | "hans";
/** The script of a Chinese text, or null when it is not Chinese, too short or really mixed. */
export function scriptOf(text: string): { script: Script; trad: number; simp: number } | null {
  if (scriptCounts(text).kana > 0) return null;
  let trad = 0;
  let simp = 0;
  for (let i = 0; i < text.length; i++) {
    if (!isHan(text.charCodeAt(i))) continue;
    if (toSimplified(text, i)) trad++;
    else if (toTraditional(text, i)) simp++;
  }
  const n = trad + simp;
  if (n < 4) return null;
  if (trad / n >= 0.75) return { script: "hant", trad, simp };
  if (simp / n >= 0.75) return { script: "hans", trad, simp };
  return null;
}
