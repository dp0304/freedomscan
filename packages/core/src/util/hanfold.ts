import { MORE_PAIRS } from "./han-pairs.ts";

/**
 * Traditional → Simplified Chinese folding for SEARCH ONLY (never for display), so a query typed
 * in one script finds documents written in the other (收據 ↔ 收据, 帳單 ↔ 账单).
 * The table covers the ~900 most frequent characters that differ, biased towards document
 * vocabulary. Folding is lossy by design (髮/發 → 发); both sides of a match are folded the same way.
 */

const PAIRS = `
萬万 與与 專专 業业 東东 絲丝 兩两 嚴严 喪丧 個个 豐丰 臨临 為为 麗丽 舉举 義义 烏乌 樂乐 喬乔 習习 鄉乡
書书 買买 亂乱 爭争 於于 虧亏 雲云 亞亚 產产 畝亩 親亲 億亿 僅仅 從从 侖仑 倉仓 儀仪 們们 價价 眾众 優优
夥伙 會会 傘伞 偉伟 傳传 傷伤 倫伦 偽伪 體体 餘余 傭佣 俠侠 侶侣 偵侦 側侧 僑侨 係系 倆俩 儉俭 債债 傾倾
償偿 儲储 兒儿 兌兑 黨党 蘭兰 關关 興兴 養养 獸兽 內内 岡冈 冊册 寫写 軍军 農农 馮冯 衝冲 決决 況况 凍冻
淨净 涼凉 減减 湊凑 幾几 鳳凤 憑凭 凱凯 擊击 劃划 劉刘 則则 剛刚 創创 刪删 別别 劑剂 劍剑 剝剥 劇剧 勸劝
辦办 務务 動动 勵励 勁劲 勞劳 勢势 勳勋 勻匀 區区 醫医 華华 協协 單单 賣卖 盧卢 滷卤 臥卧 衛卫 卻却 廠厂
廳厅 曆历 歷历 厲厉 壓压 厭厌 廁厕 廂厢 廈厦 廚厨 縣县 參参 雙双 發发 變变 敘叙 疊叠 葉叶 號号 嘆叹 後后
嚇吓 呂吕 嗎吗 啟启 吳吴 員员 嗆呛 嗚呜 詠咏 嚨咙 響响 啞哑 嘩哗 喲哟 嘮唠 喚唤 嘖啧 嘯啸 噴喷 嘍喽 噓嘘
囑嘱 團团 園园 圍围 國国 圖图 圓圆 聖圣 場场 壞坏 塊块 堅坚 壇坛 壩坝 墳坟 墜坠 壘垒 墾垦 墊垫 塹堑 墮堕
牆墙 壯壮 聲声 殼壳 壺壶 處处 備备 複复 夠够 頭头 誇夸 夾夹 奪夺 奮奋 獎奖 奧奥 妝妆 婦妇 媽妈 嬌娇 娛娱
嬰婴 嬸婶 孫孙 學学 寧宁 寶宝 實实 寵宠 審审 憲宪 宮宫 寬宽 賓宾 寢寝 對对 尋寻 導导 壽寿 將将 爾尔 塵尘
堯尧 尷尴 屍尸 盡尽 層层 屆届 屬属 屢屡 嶼屿 歲岁 豈岂 崗岗 島岛 嶺岭 峽峡 巒峦 鞏巩 幣币 帥帅 師师 帳账
帐账 賬账 簾帘 幟帜 帶带 幫帮 莊庄 慶庆 廬庐 庫库 應应 廟庙 龐庞 廢废 開开 異异 棄弃 張张 彌弥 彎弯 彈弹
強强 歸归 當当 錄录 彥彦 徹彻 徑径 禦御 憶忆 憂忧 懷怀 態态 憐怜 總总 戀恋 懇恳 惡恶 惱恼 悅悦 懸悬 憫悯
驚惊 懼惧 慘惨 懲惩 慚惭 慣惯 憤愤 願愿 懶懒 戲戏 戰战 戶户 紮扎 撲扑 託托 執执 擴扩 掃扫 揚扬 擾扰 撫抚
拋抛 摳抠 搶抢 護护 報报 擔担 擬拟 攏拢 揀拣 擁拥 攔拦 擰拧 撥拨 擇择 掛挂 摯挚 撓挠 擋挡 掙挣 擠挤 揮挥
撈捞 損损 撿捡 換换 搗捣 據据 擄掳 擲掷 撣掸 攬揽 攙搀 擱搁 摟搂 攪搅 攜携 攝摄 擺摆 搖摇 攤摊 撐撑 攢攒
敵敌 斂敛 數数 齋斋 鬥斗 斬斩 斷断 無无 舊旧 時时 曠旷 顯显 晉晋 曬晒 曉晓 暈晕 暉晖 暫暂 術术 樸朴 機机
殺杀 雜杂 權权 條条 來来 楊杨 傑杰 極极 構构 樞枢 棗枣 槍枪 楓枫 櫃柜 檸柠 柵栅 標标 棧栈 棟栋 欄栏 樹树
棲栖 樣样 橋桥 樺桦 檔档 夢梦 檢检 樓楼 欖榄 檻槛 檳槟 橫横 櫻樱 櫥橱 歡欢 歐欧 殘残 殯殡 毆殴 毀毁 畢毕
斃毙 氣气 氫氢 匯汇 滙汇 漢汉 湯汤 溝沟 沒没 淪沦 滄沧 滬沪 淚泪 瀉泻 潑泼 澤泽 潔洁 灑洒 窪洼 淺浅 漿浆
澆浇 濁浊 測测 濟济 瀏浏 渾浑 濃浓 濤涛 澇涝 漣涟 渦涡 滌涤 潤润 澗涧 漲涨 澀涩 澱淀 淵渊 漬渍 漸渐 漁渔
滲渗 溫温 遊游 灣湾 濕湿 潰溃 濺溅 滾滚 滯滞 滿满 濾滤 濫滥 濱滨 灘滩 瀟潇 潛潜 瀾澜 瀨濑 瀕濒 滅灭 燈灯
靈灵 災灾 燦灿 爐炉 燉炖 點点 煉炼 熾炽 爍烁 爛烂 燭烛 煙烟 煩烦 燒烧 燴烩 燙烫 熱热 煥焕 愛爱 爺爷 牽牵
犧牺 狀状 猶犹 狽狈 獨独 狹狭 獅狮 獄狱 獵猎 豬猪 貓猫 獻献 瑪玛 環环 現现 璽玺 瓏珑 瑣琐 瓊琼 電电 畫画
暢畅 療疗 瘡疮 瘋疯 癢痒 癡痴 癱瘫 癮瘾 皺皱 盞盏 鹽盐 監监 蓋盖 盜盗 盤盘 睜睁 瞞瞒 矚瞩 矯矫 礦矿 碼码
磚砖 礎础 碩硕 確确 鹼碱 礙碍 禮礼 禍祸 祿禄 禪禅 離离 禿秃 稈秆 種种 積积 稱称 穢秽 穩稳 窮穷 竊窃 竅窍
窯窑 竄窜 窩窝 窺窥 豎竖 競竞 筆笔 筍笋 箋笺 籠笼 箏筝 籌筹 簽签 簡简 籃篮 篩筛 築筑 篤笃 籬篱 簍篓 類类
糧粮 糾纠 紀纪 約约 紅红 紋纹 納纳 紐纽 純纯 紗纱 紙纸 級级 紛纷 紡纺 緊紧 細细 紳绅 紹绍 終终 組组 絆绊
結结 絕绝 絞绞 絡络 給给 絨绒 統统 綁绑 絹绢 經经 繼继 續续 綺绮 綽绰 綻绽 綠绿 綴缀 綸纶 綢绸 緞缎 緝缉
緒绪 線线 緣缘 編编 緩缓 緬缅 緯纬 練练 緻致 縛缚 縫缝 縮缩 縱纵 縷缕 繃绷 績绩 織织 繞绕 繡绣 繩绳 繪绘
繭茧 繳缴 繹绎 纏缠 纖纤 纜缆 網网 羅罗 罰罚 罷罢 羈羁 翹翘 聳耸 聶聂 聾聋 職职 聯联 聰聪 肅肃 腸肠 膚肤
腫肿 脹胀 膽胆 勝胜 朧胧 脛胫 膠胶 脈脉 臍脐 腦脑 膿脓 腳脚 脫脱 臉脸 臘腊 膩腻 騰腾 艦舰 艙舱 艱艰 豔艳
藝艺 節节 蕪芜 蘆芦 葦苇 蒼苍 蘋苹 莖茎 薦荐 薈荟 藥药 蔭荫 莢荚 蓮莲 獲获 穫获 瑩莹 鶯莺 蘿萝 螢萤 營营
縈萦 蕭萧 薩萨 蔥葱 蔣蒋 藍蓝 薔蔷 藹蔼 蘊蕴 虜虏 慮虑 蟲虫 蝦虾 雖虽 螞蚂 蠶蚕 蟻蚁 蠟蜡 蟬蝉 蠅蝇 蠻蛮
銜衔 補补 襯衬 襖袄 襪袜 襲袭 裝装 褲裤 見见 觀观 規规 覓觅 視视 覽览 覺觉 觸触 訂订 計计 訊讯 討讨 訓训
記记 講讲 諱讳 訝讶 許许 論论 訟讼 諷讽 設设 訪访 訣诀 證证 評评 識识 詐诈 訴诉 診诊 詞词 詔诏 譯译 試试
詩诗 誠诚 話话 誕诞 詮诠 詭诡 詢询 該该 詳详 誡诫 誣诬 語语 誤误 誘诱 說说 誦诵 請请 諸诸 諾诺 讀读 課课
誰谁 調调 諒谅 談谈 誼谊 謀谋 諜谍 謊谎 諧谐 謂谓 諮谘 謎谜 謝谢 謠谣 謙谦 謹谨 謬谬 譜谱 譴谴 貝贝 貞贞
負负 貢贡 財财 責责 賢贤 敗败 貨货 質质 販贩 貪贪 貧贫 貶贬 購购 貯贮 貫贯 貳贰 賤贱 貼贴 貴贵 貸贷 貿贸
費费 賀贺 賊贼 賈贾 賄贿 賃赁 賂赂 資资 賦赋 賭赌 贖赎 賞赏 賜赐 賠赔 賴赖 贅赘 賺赚 賽赛 贊赞 贈赠 贏赢
趙赵 趕赶 趨趋 躍跃 跡迹 踐践 蹤踪 軀躯 車车 軌轨 軒轩 轉转 輪轮 軟软 轟轰 軸轴 輕轻 載载 轎轿 較较 輔辅
輛辆 輩辈 輝辉 輸输 轄辖 輯辑 輾辗 輿舆 轍辙 辭辞 辯辩 邊边 遼辽 達达 遷迁 過过 邁迈 運运 還还 這这 進进
遠远 違违 連连 遲迟 適适 選选 遜逊 遞递 邏逻 遺遗 鄧邓 郵邮 鄰邻 鬱郁 鄭郑 醞酝 醬酱 釀酿 釋释 裏里 裡里
鑒鉴 鑑鉴 針针 釘钉 釣钓 鈣钙 鈍钝 鈔钞 鐘钟 鍾钟 鋼钢 鑰钥 欽钦 鈞钧 鉤钩 鈕钮 錢钱 鉗钳 鑽钻 鉀钾 鐵铁
鉑铂 鈴铃 鉛铅 鉚铆 鐺铛 銅铜 鋁铝 鎧铠 銘铭 銀银 鑄铸 鋪铺 鏈链 銷销 鎖锁 鋰锂 鍋锅 銹锈 鋒锋 鋅锌 銳锐
錯错 錨锚 錫锡 鑼锣 錘锤 錐锥 錦锦 錠锭 鍵键 鋸锯 鍛锻 鍍镀 鎂镁 鎮镇 鎳镍 鎊镑 鏡镜 鐮镰 鑲镶 長长 門门
閃闪 閉闭 問问 闖闯 閏闰 閑闲 間间 悶闷 閘闸 鬧闹 閨闺 聞闻 閩闽 閥阀 閣阁 閱阅 闡阐 闊阔 隊队 陽阳 陰阴
陣阵 階阶 際际 陸陆 陳陈 陝陕 險险 隨随 隱隐 隸隶 難难 雛雏 霧雾 靂雳 靜静 韓韩 韻韵 頁页 頂顶 項项 順顺
須须 頑顽 顧顾 頓顿 頒颁 頌颂 預预 領领 頗颇 頸颈 頻频 頹颓 穎颖 顆颗 題题 顏颜 額额 顛颠 顫颤 風风 颳刮
飄飘 飛飞 飢饥 飯饭 飲饮 飾饰 飽饱 飼饲 餃饺 餅饼 餌饵 餓饿 餡馅 館馆 饅馒 馬马 馭驭 駁驳 驢驴 駛驶 駐驻
駕驾 驛驿 罵骂 驕骄 驗验 駿骏 騎骑 騙骗 騷骚 驟骤 髒脏 魚鱼 鮮鲜 鯨鲸 鳥鸟 雞鸡 鴨鸭 鴻鸿 鵝鹅 鷹鹰 鶴鹤
麥麦 黃黄 齊齐 齒齿 齡龄 龍龙 龜龟 臺台 颱台 檯台 髮发 麵面 鬆松 範范 製制 準准 週周 闆板 乾干 幹干 隻只
誌志 鍊炼 稅税 繫系 噸吨 廣广 蘇苏 嶽岳 衚胡 鬍胡 豐丰 歷历 劵券 傢家 綫线 衆众 鷄鸡 註注 皚皑 瀋沈
潁颍 靦腼 憑凭 鈦钛 銓铨 錶表 鬨哄 撐撑 粧妆 汙污 遲迟 闕阙 闔阖 墻墙 瓊琼 礫砾 蘊蕴 蝕蚀 謄誊 譽誉 讓让
讚赞 豎竖 貍狸 轆辘 釐厘 鎚锤 闢辟 驅驱 髖髋 鬢鬓 黴霉 齣出 嚮向 卹恤 穀谷 薑姜 菸烟 痲麻 蘚藓 蠔蚝 釁衅
`;

let MAP: Map<number, string> | null = null;

function table(): Map<number, string> {
  if (MAP) return MAP;
  const m = new Map<number, string>();
  for (const pair of PAIRS.split(/\s+/)) {
    const chars = Array.from(pair);
    if (chars.length !== 2) continue;
    const t = chars[0]!.codePointAt(0)!;
    if (!m.has(t)) m.set(t, chars[1]!);
  }
  MAP = m;
  return m;
}

/** Fold one code point (Traditional → Simplified when known). */
export function hanFoldChar(ch: string): string {
  return table().get(ch.codePointAt(0)!) ?? ch;
}

/** Fold a string of Han characters to Simplified (length-preserving for BMP characters). */
export function hanFold(s: string): string {
  const t = table();
  let out = "";
  for (const ch of s) out += t.get(ch.codePointAt(0)!) ?? ch;
  return out;
}

let ALIKE: Map<string, string> | null = null;
/** All ways of writing one character, itself first: "繳" → "繳缴", "缴" → "缴繳", "税" → "税稅". */
export function hanVariants(ch: string): string {
  if (!ALIKE) {
    ALIKE = new Map();
    for (const [t, s] of table()) ALIKE.set(s, (ALIKE.get(s) ?? "") + String.fromCodePoint(t));
  }
  const s = hanFoldChar(ch);
  return ch + Array.from(s + (ALIKE.get(s) ?? "")).filter((c) => c !== ch).join("");
}

let ALL: Map<string, string> | null = null;
/** The table above and the rarer characters: 確認, 會議, 維修. */
function pairs(): Map<string, string> {
  if (ALL) return ALL;
  ALL = new Map([["帐", "账"]]);
  for (let i = 0; i < MORE_PAIRS.length; i += 2) ALL.set(MORE_PAIRS[i]!, MORE_PAIRS[i + 1]!);
  for (const [t, s] of table()) {
    const c = String.fromCodePoint(t);
    if (!ALL.has(c)) ALL.set(c, s === "帐" ? "账" : s);
  }
  return ALL;
}

/** For comparing only: the same key for both scripts, character by character (the length stays). */
export function hanKey(s: string): string {
  const t = pairs();
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    out += c < "\u3400" ? c : (t.get(c) ?? c);
  }
  return out;
}

/** The characters that `hanKey` turns into `c`. */
export function hanKeyOf(c: string): string[] {
  const out: string[] = [];
  for (const [t, s] of pairs()) if (s === c) out.push(t);
  return out;
}

/** Characters that only exist in Traditional script (for zh-Hant vs zh-Hans detection). */
export function isTraditionalOnly(cp: number): boolean {
  return table().has(cp);
}

let MAINLAND: Set<string> | null = null;
/** Simplified forms that Taiwan (Big5) or Japan (Shift-JIS) write, too: they say nothing about where a paper is from. */
const SHARED = "万与个丰乱争于云从价优伙会体余佣侠系儿党内册写冲决况凉几凭划剥励区医却厂厦厨参双叙叶号后咏嘘嘱国圣坏堕壮声复夸奥学宁宝寝寿将尸尽届属屡岭峡帘庄异弃弥弯当彦径御怀怜恋悦惊惧惨愿扎扑托扰抛担挂据携数斗断无旧晋晒朴机条来杰极构枢柜栖档梦楼横欧残殴气没泪洁洒洼浅涛淀渊温游湾湿滞潜灯炉炖点烟状犹独狭猪猫献画痒痴盖盗确碍礼禄禅离种称窃笋筝筑篱粮致茧网胆胜脉脚脱腊芦苹茎荐葱蒋虫蚕蜡蝉蛮装触赶迹践踪躯辞适郁里随隶静韵刮麦黄台面松范制准周板干只志税吨广岳胡券家注沈表哄污誉狸厘辟霉出向恤谷姜麻蚝";
/** Characters that only the mainland writes: 发, 单, 额, 账. */
export function isMainlandOnly(ch: string): boolean {
  if (!MAINLAND) {
    MAINLAND = new Set(table().values());
    for (const c of SHARED) MAINLAND.delete(c);
  }
  return MAINLAND.has(ch);
}
