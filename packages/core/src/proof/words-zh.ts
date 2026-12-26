/**
 * 錯別字: words that are written wrong often enough to be sure without a language model.
 *
 * Each line: wrong, right, not after one of these, not before one of these ("." = no limit; "^…" =
 * only at the start of a clause or after one of these). The limits keep the rule from firing where
 * the characters only happen to meet: 以經 is wrong in 以經完成, but not in 可以經由 or 以經濟. Written in Traditional Chinese; Simplified is derived by folding.
 * What dictionaries accept as a variant (部份, 布署, 渡假, 瞭若指掌, 不加思索) is not in here, and
 * neither is anything that is also right in daily use: 本期未付, 年未滿, 分辨公母.
 */
import { simplified } from "./script.ts";

const LIST = `
以經 已經 可足得予加所難借藉何是用非 濟營由過費驗歷理常典紀貿銷辦手文書史脈絡度緯期
己經 已經 自知利克律 濟營
巳經 已經 辰 .
一但 一旦 ^而且並倘若故因此如 .
既使 即使 . 得用
即然 既然 立隨當 後
幅射 輻射 . .
按裝 安裝 . 置備箱訂運載
穿流不息 川流不息 . .
迫不急待 迫不及待 . .
一股作氣 一鼓作氣 . .
甘敗下風 甘拜下風 . .
默守成規 墨守成規 . .
變本加利 變本加厲 . .
走頭無路 走投無路 . .
鬼鬼崇崇 鬼鬼祟祟 . .
作崇 作祟 . 拜高尚明敬
不徑而走 不脛而走 . .
濫芋充數 濫竽充數 . .
世外桃園 世外桃源 . .
心無旁鶩 心無旁騖 . .
趨之若騖 趨之若鶩 . .
明查秋毫 明察秋毫 . .
金壁輝煌 金碧輝煌 . .
相形見拙 相形見絀 . .
人才擠擠 人才濟濟 . .
入不付出 入不敷出 . .
出奇不意 出其不意 . .
無遠弗界 無遠弗屆 . .
莫明其妙 莫名其妙 . .
不可思義 不可思議 . .
蜂湧而至 蜂擁而至 . .
一諾千斤 一諾千金 . .
破斧沉舟 破釜沉舟 . .
懸樑刺骨 懸樑刺股 . .
食不裹腹 食不果腹 . .
委屈求全 委曲求全 . .
竭澤而魚 竭澤而漁 . .
仗義直言 仗義執言 . .
再所難免 在所難免 一 .
再所不惜 在所不惜 . .
在接再厲 再接再厲 . .
不醒人事 不省人事 . .
草管人命 草菅人命 . .
病入膏盲 病入膏肓 . .
滄海一栗 滄海一粟 . .
首屈一職 首屈一指 . .
名列前矛 名列前茅 . .
汗流夾背 汗流浹背 . .
原形必露 原形畢露 . .
提綱揳領 提綱挈領 . .
有持無恐 有恃無恐 . .
如火如茶 如火如荼 . .
針貶 針砭 . .
寒喧 寒暄 . .
松馳 鬆弛 . 名
鬆馳 鬆弛 . .
急燥 急躁 . .
暴燥 暴躁 . .
煩燥 煩躁 . .
浮燥 浮躁 . .
乾躁 乾燥 . .
脈膊 脈搏 . .
防礙 妨礙 消國 於
煩腦 煩惱 . .
苦腦 苦惱 . .
籍口 藉口 國戶原本祖 .
慰籍 慰藉 . .
遷徒 遷徙 . .
供獻 貢獻 提 血花
貫例 慣例 一連 行
報消 報銷 . 息
簽屬 簽署 . 於
申清 申請 . 楚
帳蓬 帳篷 . .
竟賽 競賽 究畢 .
竟爭 競爭 究畢 取
竟標 競標 究畢 .
競然 竟然 . .
究競 究竟 . 爭賽技標選合
辨公 辦公 分 .
辨理 辦理 分明 由性
辨法 辦法 分明 .
辨論 辯論 思 .
辨護 辯護 . .
辯別 辨別 . .
辯識 辨識 . .
侯選人 候選人 諸 .
時侯 時候 . .
問侯 問候 . .
氣侯 氣候 . .
等侯 等候 . .
侯補 候補 諸 .
侯診 候診 諸 .
諸候 諸侯 . 選補診
刻服 克服 立即此時片深 .
報歉 抱歉 . .
陪償 賠償 . .
賠伴 陪伴 . .
陪養 培養 . .
培同 陪同 栽 .
成積單 成績單 形達完生 .
成積優 成績優 形達完生 .
累績 累積 . .
消廢者 消費者 取撤 .
消廢金 消費金 取撤 .
消廢稅 消費稅 取撤 .
浪廢 浪費 . .
建義 建議 . 勇塾
會義 會議 社 務工憤賣診消演
協義 協議 . .
付責 負責 交應支給託未 .
負款 付款 自 項
水籠頭 水龍頭 . .
復印 複印 . .
重復 重複 慎 興
答複 答覆 . 雜印
回複 回覆 . 雜印
反複 反覆 . 雜印
恢複 恢復 . .
修複 修復 . 雜
收複 收復 . 雜
末來 未來 週周年歲月期始段 臨訪到
末經 未經 週周年歲月期始段 .
末滿 未滿 週周年歲月期始段 .
末成年 未成年 週周年歲月期始段 .
末依 未依 週周年歲月期始段 .
末能 未能 週周年歲月期始段 .
未尾 末尾 . 隨
自已的 自己的 . .
自已人 自己人 . .
權力義務 權利義務 . .
權力人 權利人 . .
合約書書 合約書 . .
法津 法律 . .
侍遇 待遇 . .
招侍 招待 . 者
期侍 期待 . .
既將 即將 . 其之
立既 立即 . .
隨既 隨即 . .
必需在 必須在 . .
必需於 必須於 . .
必需先 必須先 . .
必需經 必須經 . .
必需由 必須由 . .
須求 需求 . .
內函 內涵 國校市境省縣區院部 件授數
含概 涵蓋 . 念要述況算率括略
包函 包涵 . .
函蓋 涵蓋 . 章
裝璜 裝潢 . .
璀燦 璀璨 . .
按步就班 按部就班 . .
自曝自棄 自暴自棄 . .
不落巢臼 不落窠臼 . .
美侖美奐 美輪美奐 . .
融匯貫通 融會貫通 . .
察顏觀色 察言觀色 . .
飲鳩止渴 飲鴆止渴 . .
談笑風聲 談笑風生 . .
關懷倍至 關懷備至 . .
責無旁代 責無旁貸 . .
獨擋一面 獨當一面 . .
獨挡一面 獨當一面 . .
重蹈覆徹 重蹈覆轍 . .
如雷灌耳 如雷貫耳 . .
遺笑大方 貽笑大方 . .
功虧一潰 功虧一簣 . .
竟競業業 兢兢業業 . .
競競業業 兢兢業業 . .
戰戰競競 戰戰兢兢 . .
`;

/** Only in Simplified Chinese; Taiwan accepts or writes these differently. */
const HANS_ONLY = `
布署 部署 公发 .
再接再励 再接再厉 . .
自立更生 自力更生 . .
渡假 度假 . .
象样 像样 . .
好象 好像 . 牙
帐号 账号 . .
帐户 账户 . .
帐单 账单 . .
座落 坐落 一这那每 .
复盖 覆盖 恢修 章
做为 作为 . .
既刻 即刻 . .
`;

export interface WrongWord {
  wrong: string;
  right: string;
  notAfter: string;
  /** Only at the start of a clause or after one of these. */
  onlyAfter?: string;
  notBefore: string;
  /** A widespread variant rather than a mistake. */
  mild: boolean;
}

function parse(list: string, mild: Set<string>, map: (s: string) => string = (s) => s): WrongWord[] {
  const out: WrongWord[] = [];
  for (const line of list.trim().split("\n")) {
    const [wrong, right, a, b] = line.split(" ").map(map) as [string, string, string, string];
    out.push({ wrong, right, notAfter: a === "." || a[0] === "^" ? "" : a, ...(a[0] === "^" ? { onlyAfter: a.slice(1) } : {}), notBefore: b === "." ? "" : b, mild: mild.has(wrong) });
  }
  return out;
}

let hant: WrongWord[] | null = null;
let hans: WrongWord[] | null = null;

/** The list for one script. */
export function wrongWords(script: "hant" | "hans"): WrongWord[] {
  if (script === "hant") return (hant ??= parse(LIST, new Set(["既將", "按步就班", "莫明其妙", "裝璜", "仗義直言"])));
  // 借口, 干燥 and 回复 are the right words there; 復 and 複 are one character.
  return (hans ??= [
    ...parse(LIST.replace(/^(?:籍口|復印|重復|答複|回複|反複|恢複|修複|收複|松馳|鬆馳|乾躁) .*\n/gm, ""), new Set(["既将", "按步就班", "莫明其妙", "装璜", "仗义直言"]), simplified),
    { wrong: "籍口", right: "借口", notAfter: "国户原本祖", notBefore: "", mild: false },
    { wrong: "松驰", right: "松弛", notAfter: "", notBefore: "名", mild: false },
    { wrong: "干躁", right: "干燥", notAfter: "", notBefore: "", mild: false },
    ...parse(HANS_ONLY, new Set(["渡假", "帐号", "帐户", "帐单", "做为", "座落"])),
  ]);
}
