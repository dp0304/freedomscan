/**
 * Simplified ⇄ Traditional Chinese with the words of the place: 软件 is 軟體 in Taiwan, 網路 is 网络 on the
 * mainland. Dictionaries: OpenCC (Apache-2.0).
 */
import * as data from "./data.ts";
import { convertWith, table, type Step } from "./table.ts";

/**
 * What the dictionaries leave as it is, though nobody on the mainland says it: 保固, 月台, 鮭魚. A row that
 * stays the same protects a longer word: 公車 is a bus, 辦公車輛 none.
 */
const MORE = `資料=資料 保固=保修 透過=通過 滲透過=滲透過 穿透過=穿透過 品質=質量 品質量=品質量 品質地=品質地 月台=站臺 月台北=月台北 月台灣=月台灣 月台中=月台中
月台南=月台南 月台東=月台東 月台股=月台股 月台幣=月台幣 帳戶=賬戶 帳號=賬號 帳單=賬單 對帳單=對賬單 轉帳=轉賬 入帳=入賬 記帳=記賬 帳款=賬款 帳目=賬目 公克=克 公釐=毫米
公分=厘米 辦公分=辦公分 公尺=米 平方公尺=平方米 立方公尺=立方米 公升=升 起司=芝士 起司法=起司法 起司機=起司機 優格=酸奶 鮭魚=三文魚 鮪魚=金槍魚 鳳梨=菠蘿 芭樂=番石榴 酪梨=牛油果
奇異果=獼猴桃 柳橙=橙子 花椰菜=菜花 高麗菜=捲心菜 便當=盒飯 方便當=方便當 以便當=以便當 捷運=地鐵 公車=公交車 辦公車=辦公車 機車=摩托車 司機車=司機車 機車輛=機車輛 停車格=停車位 航廈=航站樓
身分證=身份證 郵遞區號=郵政編碼 行動電話=手機 智慧型手機=智能手機 健保=醫保 宅配=快遞 國中生=初中生 國小生=小學生 幼稚園=幼兒園 電扶梯=自動扶梯 手扶梯=扶梯 保麗龍=泡沫塑料 冷氣機=空調 瓦斯=燃氣
洽詢=諮詢 應徵者=應聘者 薪資=工資 特休=年假 影本=複印件 電影本=電影本 折價券=優惠券 醫師=醫生 處方箋=處方 拖吊=拖走 飯店=酒店 旅宿=住宿`.replaceAll(" ", "\n");

const lazy = (make: () => Step[]): (() => Step[]) => {
  let steps: Step[] | null = null;
  return () => (steps ??= make());
};
const toTaiwan = lazy(() => [table(data.ST_CHARS, data.ST_PHRASES), table(data.TW_CHARS, data.TW_PHRASES)]);
const toMainland = lazy(() => [table(data.TW_BACK_CHARS, `${data.TW_BACK_PHRASES}\n${MORE}`), table(data.TS_CHARS, data.TS_PHRASES)]);

/** Traditional characters and Taiwanese words. */
export const taiwanese = (text: string): string => toTaiwan().reduce(convertStep, text);
/** Simplified characters and mainland words. */
export const mainland = (text: string): string => toMainland().reduce(convertStep, text);
const convertStep = (text: string, step: Step): string => convertWith(text, step);

/** Which of the two scripts a text is in, by the characters only one of them has; null when nothing tells. */
export function scriptOf(text: string): "Hant" | "Hans" | null {
  const [traditional, simple] = SCRIPTS();
  let n = 0;
  for (const c of text) n += Number(traditional.has(c)) - Number(simple.has(c));
  return n > 0 ? "Hant" : n < 0 ? "Hans" : null;
}
let scripts: [ReadonlySet<string>, ReadonlySet<string>] | null = null;
const SCRIPTS = (): [ReadonlySet<string>, ReadonlySet<string>] => {
  if (scripts) return scripts;
  const [there, back] = [table(data.ST_CHARS, "").chars, table(data.TS_CHARS, "").chars];
  // 后 and 台 are written in both.
  return (scripts = [new Set([...back.keys()].filter((c) => !there.has(c))), new Set([...there.keys()].filter((c) => !back.has(c)))]);
};
