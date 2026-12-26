/** Running text: articles, letters, reports, columns, vertical writing, a contract with a seal. */
import { type BenchDoc, page, seal } from "./common.ts";

const A4 = { widthMm: 210, heightMm: 297 };

const zhArticle: BenchDoc = {
  id: "zh-notice",
  script: "zh-Hans",
  kind: "text",
  ...A4,
  html: page(
    "zh-Hans",
    `<div class="top c" data-r="header" style="font-size:9pt">示例市图书馆文件</div>
<h1>关于调整自习室开放时间的通知</h1>
<p>各位读者：</p>
<p class="i">为了更好地服务广大读者，经研究决定，自2026年3月1日起，对本馆自习室的开放时间进行调整。现将有关事项通知如下，请各位读者提前安排好时间，并互相转告。</p>
<h2>一、开放时间</h2>
<p class="i">周一至周五为上午八点至晚上十点，周六、周日及法定节假日为上午九点至下午六点。每月最后一个星期一为设备维护日，当天闭馆，不对外开放。</p>
<h2>二、预约方式</h2>
<p class="i">读者可以通过本馆网站或服务台预约座位，每人每天限预约一次，每次最长不超过四小时。预约成功后三十分钟内未到者，系统将自动释放座位；一个月内累计三次未到者，暂停预约资格七天。</p>
<h2>三、注意事项</h2>
<p data-r="list">1. 请保持安静，手机请调至静音状态；</p>
<p data-r="list">2. 请勿在室内饮食，可携带有盖的水杯；</p>
<p data-r="list">3. 离开座位超过三十分钟的，请带走个人物品，本馆不负保管责任，工作人员有权清理长时间占座的物品；</p>
<p data-r="list">4. 爱护公共设施，损坏照价赔偿。</p>
<p class="i">如有疑问，请拨打咨询电话000-12345678，或发送邮件至service@example.com。感谢各位读者一直以来的理解与支持。</p>
<p class="r" style="margin-top:8mm">示例市图书馆</p>
<p class="r">2026年2月10日</p>
<div class="bottom c" data-r="pageNumber" style="font-size:9pt">第1页 共1页</div>`,
    ".i{text-indent:2em;text-align:justify}h2{font-family:'PingFang SC'}",
  ),
};

const hantLetter: BenchDoc = {
  id: "hant-letter",
  script: "zh-Hant",
  kind: "text",
  ...A4,
  html: page(
    "zh-Hant",
    `<h1>社區大樓管理委員會公告</h1>
<p><b>主旨：</b>本大樓訂於民國115年11月20日辦理外牆清洗作業，敬請住戶配合。</p>
<p><b>說明：</b></p>
<p data-r="list" class="l">一、依據第八次區分所有權人會議決議辦理，施工期間自上午九時起至下午五時止，預計三個工作天完成。</p>
<p data-r="list" class="l">二、施工期間請將陽台衣物及盆栽移至室內，並關閉門窗，以免清洗用水濺入屋內造成損失。</p>
<p data-r="list" class="l">三、清洗作業進行時將暫停使用頂樓及中庭，請勿靠近施工區域，並留意兒童安全。</p>
<p data-r="list" class="l">四、如遇雨天或強風，施工日期順延，管理室將另行張貼公告通知。</p>
<h2>聯絡方式</h2>
<p>管理室服務時間為每日上午八時至晚上十時，電話：(00) 1234-5678，分機 101。若住戶對本次施工有任何意見，請於11月15日前以書面向管理室提出，委員會將於三日內回覆。</p>
<p>感謝各位住戶的支持與配合，讓我們共同維護良好的居住環境。</p>
<p class="r" style="margin-top:10mm">示範社區管理委員會 敬啟</p>
<p class="r">中華民國115年11月5日</p>`,
    ".l{padding-left:2em;text-indent:-2em;text-align:justify}",
    { serif: false, size: "11.5pt" },
  ),
};

const enReport: BenchDoc = {
  id: "en-report",
  script: "en",
  kind: "text",
  ...A4,
  html: page(
    "en",
    `<div class="top" style="display:flex;justify-content:space-between;font-size:9pt"><span data-r="header">Sample Energy Cooperative</span><span data-r="header">Annual Review 2026</span></div>
<h1>Heating Costs in Shared Buildings</h1>
<p class="c" style="font-style:italic">Prepared for the members' meeting on 14 March 2026</p>
<h2>1. Summary</h2>
<p class="j" lang="en">Over the past three winters the cooperative has recorded the consumption of all 48 flats. The figures show that costs per square metre fell by eleven percent after the boiler was replaced, although the outdoor temperature was lower than the long-term average in both of the following seasons.</p>
<p class="j" lang="en">Most of the saving comes from the lower flow temperature. A smaller part can be attributed to the insulation of the basement ceiling, which was finished in October 2024 and is expected to pay for itself within nine years.</p>
<h2>2. What members can do</h2>
<ul><li>Bleed the radiators once a year, before the heating season starts.</li><li>Keep furniture and curtains away from the thermostats; a covered valve reads the wrong temperature and keeps the radiator hot for longer than necessary.</li><li>Report noises and leaks to the caretaker immediately.</li></ul>
<h2>3. Next steps</h2>
<ol><li>The board collects three offers for the replacement of the circulation pumps.</li><li>Members vote on the offers in May.</li><li>Work starts in June and takes about two weeks.</li></ol>
<p class="j" lang="en">Questions about individual bills should be sent to the office in writing. We answer within ten working days. The complete table of readings is available on request and will be published, without names, together with the minutes of the meeting.</p>
<div class="bottom" style="display:flex;justify-content:space-between;font-size:9pt"><span data-r="footer">Internal document</span><span data-r="pageNumber">Page 1 of 4</span></div>`,
    ".j{text-align:justify;hyphens:auto}ul,ol{margin:0 0 3mm;padding-left:7mm}li{margin-bottom:1mm}",
  ),
};

const jaArticle: BenchDoc = {
  id: "ja-guide",
  script: "ja",
  kind: "text",
  ...A4,
  html: page(
    "ja",
    `<h1>市民農園の利用案内</h1>
<h2>1　利用できる方</h2>
<p class="i">市内にお住まいの方で、自ら農作業を行うことができる方が対象です。営利を目的とした利用はできません。申し込みは一世帯につき一区画までとします。</p>
<h2>2　利用期間と料金</h2>
<table class="g" style="width:120mm;margin:2mm 0"><tr><th class="c">区画</th><th class="c">面積</th><th class="c">年間料金</th></tr><tr><td class="c">A区画</td><td class="c">15㎡</td><td class="r">6,000円</td></tr><tr><td class="c">B区画</td><td class="c">30㎡</td><td class="r">11,500円</td></tr></table>
<p class="i">利用期間は4月1日から翌年の3月31日までです。更新を希望する場合は、2月末日までに更新届を提出してください。</p>
<h2>3　申し込み方法</h2>
<p class="i">申込書に必要事項を記入し、窓口へ直接提出するか、郵送でお申し込みください。応募者多数の場合は抽選を行い、結果は3月10日ごろに文書でお知らせします。</p>
<p data-r="list" class="l">・申込書は市役所の窓口とホームページで配布しています。</p>
<p data-r="list" class="l">・電話での申し込みは受け付けていません。</p>
<p class="r" style="margin-top:8mm">見本市役所　農政課</p>`,
    ".i{text-indent:1em;text-align:justify}.l{padding-left:1em;text-indent:-1em}h2{font-family:'Hiragino Sans'}",
  ),
};

const chart =
  '<svg viewBox="0 0 300 150" style="width:100%;display:block"><rect x="0" y="0" width="300" height="150" fill="#eef3f8"/><g fill="#4a7ab5"><rect x="30" y="70" width="30" height="60"/><rect x="80" y="50" width="30" height="80"/><rect x="130" y="35" width="30" height="95"/><rect x="180" y="55" width="30" height="75"/><rect x="230" y="25" width="30" height="105"/></g><path d="M20 130h265M20 15v115" stroke="#333" fill="none"/><path d="M45 62 95 45 145 28 195 47 245 18" stroke="#c0392b" stroke-width="2.5" fill="none"/></svg>';

const enColumns: BenchDoc = {
  id: "en-paper",
  script: "en",
  kind: "columns",
  ...A4,
  html: page(
    "en",
    `<h1 style="font-size:17pt">Counting Swifts with a Single Microphone</h1>
<p class="c">Sample Institute for Urban Birds</p>
<p class="j" lang="en" style="margin:4mm 12mm 5mm;font-size:9.5pt"><b>Abstract.</b> We describe a method that estimates the number of nesting swifts from a recording made with one microphone. In a test at twelve buildings the estimate was within two birds of the visual count in ten cases.</p>
<div class="cols"><div>
<h2>1 Introduction</h2>
<p class="j" lang="en">Common swifts nest in cavities of old buildings. When a facade is renovated the entrances are often closed, and the birds return to a wall without holes. Counting them before the work starts is therefore required in several cities, but the visual method needs two trained observers and several evenings.</p>
<p class="j" lang="en">Sound is an attractive alternative. The screaming parties that circle around the colony at dusk can be heard over a distance of more than one hundred metres, and recorders are cheap.</p>
<h2>2 Method</h2>
<p class="j" lang="en">A recorder was placed on the pavement opposite the building. We recorded for ninety minutes, starting one hour before sunset, on three evenings without rain. Calls were detected with a simple energy threshold between 4 and 8 kHz.</p>
<p class="j" lang="en">The number of birds was then estimated from the longest overlap of calls. This lower bound was multiplied by a factor that had been determined at three other colonies in the previous year.</p>
</div><div>
<div data-r="figure" style="margin-bottom:2mm">${chart}</div>
<p data-r="caption" class="c" style="font-size:9pt">Figure 1. Calls per minute at five sites.</p>
<h2>3 Results</h2>
<p class="j" lang="en">Between 4 and 31 birds were counted by eye. The acoustic estimate differed by at most two birds at ten of the twelve buildings. At the two remaining sites traffic noise covered most of the calls, and the method failed.</p>
<h2>4 Discussion</h2>
<p class="j" lang="en">The method is good enough to decide whether a building needs a closer look. It cannot tell occupied entrances from empty ones, so it does not replace the visual count where individual cavities have to be mapped.</p>
<p class="j" lang="en">Future work should test directional microphones, which would reduce the influence of traffic, and a longer season.</p>
</div></div>
<div class="bottom c" data-r="pageNumber" style="font-size:9pt">17</div>`,
    ".j{text-align:justify;hyphens:auto}.cols{display:grid;grid-template-columns:1fr 1fr;gap:8mm}h2{font-size:11.5pt;margin:3mm 0 1.5mm}",
    { size: "10pt", padding: "18mm 17mm" },
  ),
};

const zhColumns: BenchDoc = {
  id: "zh-news",
  script: "zh-Hans",
  kind: "columns",
  ...A4,
  html: page(
    "zh-Hans",
    `<h1 style="font-size:22pt;font-family:'PingFang SC'">社区菜市场完成改造重新开业</h1>
<p class="c" style="font-size:10pt">本报记者 样本 报道</p>
<div class="cols"><div>
<p class="i">经过三个月的施工，示例社区菜市场昨天重新开业。改造后的市场增加了通风设备和排水沟，摊位由原来的八十六个调整为七十二个，通道拓宽到两米五，老人推着购物车也能顺利通过。</p>
<p class="i">市场负责人介绍，这次改造共投入资金三百二十万元，其中一半来自街道的专项经费。所有摊位统一安装了电子秤，称重数据实时显示在屏幕上，顾客可以随时核对。</p>
<p class="i">“以前一到下雨天地面就积水，现在干净多了。”住在附近的居民说。</p>
</div><div>
<p class="i">为了方便上班族，市场的营业时间延长到晚上八点。二楼新开了公共厨房，居民可以把买好的食材交给工作人员加工，每道菜收费五元到十五元不等。</p>
<p class="i">据了解，全市今年计划改造二十个菜市场，目前已经完成十二个。其余八个市场将在年底前陆续开工，施工期间附近会设置临时摊位，保证居民的日常供应。</p>
<p class="i">街道办事处表示，后续将根据居民的意见继续完善停车和无障碍设施。</p>
</div><div>
<p class="i">改造期间，工作人员走访了三百多户家庭，收集到意见五百余条。其中反映最多的是停车难和气味重，新的方案针对这两个问题做了专门设计。</p>
<p class="i">市场入口处增设了四十个非机动车停车位，垃圾房移到了背街一侧，并且每天清运三次。</p>
<p class="i">下个月，市场还将举办邻里美食节，欢迎居民带着自己的拿手菜前来参加。</p>
</div></div>`,
    ".i{text-indent:2em;text-align:justify;margin:0}.cols{display:grid;grid-template-columns:1fr 1fr 1fr;gap:7mm;margin-top:4mm}",
    { size: "10.5pt", padding: "16mm 15mm" },
  ),
};

const contract: BenchDoc = {
  id: "zh-contract-seal",
  script: "zh-Hans",
  kind: "text",
  ...A4,
  html: page(
    "zh-Hans",
    `<h1>设备租赁合同</h1>
<p>合同编号：ZL-2026-0118</p>
<p>出租方（甲方）：示例设备租赁有限公司</p>
<p>承租方（乙方）：样本文化传播有限公司</p>
<p class="i">根据《中华人民共和国民法典》的有关规定，甲乙双方在平等自愿的基础上，就设备租赁事宜订立本合同，以资共同遵守。</p>
<h2>第一条 租赁设备</h2>
<p class="i">甲方将其所有的投影机三台、音响一套出租给乙方使用，设备清单见附件一。设备交付时双方当场验收，验收单经双方签字后作为本合同的组成部分。</p>
<h2>第二条 租赁期限与租金</h2>
<p class="i">租赁期自2026年3月1日起至2026年8月31日止，共六个月。月租金为人民币3,600.00元（大写：叁仟陆佰元整），乙方应于每月5日前支付当月租金。逾期支付的，每逾期一日按应付金额的千分之三支付违约金。</p>
<h2>第三条 保养与维修</h2>
<p class="i">租赁期内，设备的日常保养由乙方负责。因正常使用造成的故障，由甲方在接到通知后两个工作日内维修，费用由甲方承担；因使用不当造成的损坏，由乙方承担维修费用。</p>
<h2>第四条 争议解决</h2>
<p class="i">因履行本合同发生的争议，双方应协商解决；协商不成的，任何一方均可向甲方所在地人民法院提起诉讼。本合同一式两份，双方各执一份，自双方盖章之日起生效。</p>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:10mm;margin-top:12mm;position:relative">
<p>甲方（盖章）：示例设备租赁有限公司</p><p>乙方（盖章）：样本文化传播有限公司</p>
<p>日期：2026年2月20日</p><p>日期：2026年2月21日</p>
<div data-r="stamp" style="position:absolute;left:18mm;top:-14mm;mix-blend-mode:multiply">${seal("示例设备租赁有限公司", 40, "合同专用章")}</div>
</div>`,
    ".i{text-indent:2em;text-align:justify}",
  ),
};

const jaVertical: BenchDoc = {
  id: "ja-vertical",
  script: "ja",
  kind: "vertical",
  widthMm: 128,
  heightMm: 182,
  html: page(
    "ja",
    `<h1 style="text-align:left;margin:0 0 0 6mm;font-size:15pt">雨の日の図書館</h1>
<p class="i">朝から降り続いた雨は、昼を過ぎても止む気配がなかった。私は傘を閉じ、入口の横にある古い傘立てにそれを差し込んでから、静かに扉を押した。</p>
<p class="i">中は思ったより暖かく、紙と木の匂いがした。窓際の席には誰もいない。棚の間を歩く足音だけが、天井の高い部屋にゆっくりと響いていた。</p>
<p class="i">「何かお探しですか」と、受付の人が小さな声で言った。私は首を振り、ただ雨が止むのを待っているのだと答えた。</p>
<p class="i">その人は少し笑って、奥の棚を指さした。そこには、町の古い写真を集めた本が並んでいた。私は一冊を手に取り、窓のそばに腰を下ろした。</p>`,
    "body{writing-mode:vertical-rl}.i{text-indent:1em;margin:0;text-align:justify}",
    { padding: "18mm 14mm", size: "11pt" },
  ),
};

const hantVertical: BenchDoc = {
  id: "hant-vertical",
  script: "zh-Hant",
  kind: "vertical",
  widthMm: 148,
  heightMm: 210,
  html: page(
    "zh-Hant",
    `<h1 style="text-align:left;margin:0 0 0 7mm;font-size:16pt">山上的小茶館</h1>
<p class="i">山路走到一半，便看見那間小小的茶館。門口掛著一塊舊木牌，上面的字已經有些模糊，只有「茶」字還看得清楚。</p>
<p class="i">老闆是一位滿頭白髮的先生，見我們進來，也不多問，便端上一壺剛泡好的高山茶。茶湯金黃，入口微苦，過了一會兒，喉間卻慢慢泛起甘甜。</p>
<p class="i">窗外的雲霧時聚時散，遠處的山頭忽隱忽現。同行的朋友說，若是天氣晴朗，可以一直望到海邊的燈塔。</p>
<p class="i">我們坐了整個下午，直到太陽西斜才起身告辭。先生送到門口，笑著說：「路上慢走，下次來早一點。」</p>`,
    "body{writing-mode:vertical-rl}.i{text-indent:2em;margin:0;text-align:justify}",
    { padding: "20mm 16mm", size: "12pt" },
  ),
};

export const TEXT_DOCS: BenchDoc[] = [zhArticle, hantLetter, enReport, jaArticle, enColumns, zhColumns, contract, jaVertical, hantVertical];
