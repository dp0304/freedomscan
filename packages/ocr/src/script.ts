/**
 * One script per page. The recogniser knows Traditional and Simplified Chinese and Japanese at the same
 * time and now and then takes the neighbour's form of a character ("金额" on a Taiwanese invoice,
 * "消费税" on a Japanese receipt). On a page that is clearly in one of them, such strays are put right.
 */
import { hanFold, toTraditional } from "@freedomscan/core";

/** Simplified forms that Japanese does not use, each followed by the Japanese one. */
const JAPANESE =
  "费費对対剂剤额額项項别別编編统統贩販卖売买買单単价価总総营営业業时時间間东東车車电電话話语語说説记記订訂证証认認议議设設计計让譲请請读読课課谈談调調变変边辺达達远遠还還进進连連运運过過选選适適银銀钱銭铁鉄长長门門问問开開关関阳陽阶階际際险険难難页頁顺順预預领領频頻题題颜顔类類风風飞飛饭飯饮飲馆館验験鱼魚鲜鮮鸟鳥鸡鶏红紅级級纪紀约約纯純纸紙线線练練组組细細织織终終经経结結给給络絡绝絶继継绩績续続维維绿緑缩縮网網习習书書乐楽义義亲親亿億仅僅从従仓倉优優传伝伤傷侧側偿償储儲儿児养養军軍农農决決况況冻凍净浄减減则則创創剧劇务務动動劳労势勢华華协協卫衛厅庁历歴压圧县県发発听聴启啓员員响響团団园園围囲图図圆円场場坏壊块塊坚堅处処备備复復头頭奖奨妇婦实実审審宽寛导導层層岁歳岛島币幣师師带帯广広库庫应応废廃异異张張归帰录録态態恶悪战戦户戸扩拡扫掃护護报報择択挥揮损損换換据拠摄摂效効无無显顕暂暫术術机機杀殺杂雑权権极極构構标標树樹样様档檔桥橋检検气気汉漢汤湯测測济済浓濃满満灭滅热熱爱愛环環现現疗療盐塩监監盖蓋盘盤确確离離种種积積稳穏竞競笔筆签簽简簡紧緊纤繊绍紹绪緒缓緩缔締缘縁罚罰职職联聯肠腸胜勝脏臓脑脳艺芸节節药薬获獲虑慮补補见見规規视視觉覚览覧谢謝谱譜贝貝负負财財责責败敗货貨质質购購贮貯贴貼贵貴贷貸贸貿资資赏賞赔賠赞賛赠贈轨軌转転轮輪软軟轻軽载載较較辆輌输輸迟遅递逓遗遺邮郵邻隣酱醤释釈鉴鑑针針钢鋼铃鈴铅鉛铜銅铭銘锅鍋错錯键鍵镜鏡闭閉闻聞阅閲队隊陆陸隐隠顶頂须須顾顧饰飾饼餅驱駆黑黒龄齢";
const toJapanese = new Map<string, string>();
for (let i = 0; i < JAPANESE.length; i += 2) toJapanese.set(JAPANESE[i]!, JAPANESE[i + 1]!);

/** Characters of a page that speak for its script before a stray is believed to be one. */
const EVIDENCE = 8;
/** This many strays in a line with nothing of the page's own script: a quotation, not a mistake. */
const QUOTED = 4;

interface Written {
  text: string;
}

/** The lines, with strays from the other script replaced one to one (boxes and scores stay valid). */
export function oneScript<L extends Written>(lines: readonly L[], languages: readonly string[]): L[] {
  const main = languages[0];
  if (main !== "zh-Hant" && main !== "ja") return lines.slice();
  const swap = main === "ja" ? (text: string, i: number) => toJapanese.get(text[i]!) : (text: string, i: number) => toTraditional(text, i)?.best;
  const own = main === "ja" ? (text: string) => text.match(/[\u3041-\u30ff]/g)?.length ?? 0 : (text: string) => count(text, hanFold(text));
  const read = lines.map((l) => {
    const strays: number[] = [];
    for (let i = 0; i < l.text.length; i++) if (l.text.charCodeAt(i) >= 0x4e00 && swap(l.text, i)) strays.push(i);
    return { strays, own: own(l.text) };
  });
  const wrong = read.reduce((n, r) => n + r.strays.length, 0);
  const right = read.reduce((n, r) => n + r.own, 0);
  if (!wrong || right < EVIDENCE || wrong > right / 3) return lines.slice();
  return lines.map((l, k) => {
    const { strays, own: here } = read[k]!;
    if (!strays.length || (!here && strays.length >= QUOTED)) return l;
    const c = l.text.split("");
    for (const i of strays) c[i] = swap(l.text, i)!;
    return { ...l, text: c.join("") };
  });
}

/** Characters that simplifying changes. */
function count(a: string, b: string): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}
