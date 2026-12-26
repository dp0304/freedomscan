/** Forms from Taiwan, China, Japan and Korea. All drawn here; offices, firms and schools are invented. */
import { bl, box, boxes, comb, dots, form, type FormDoc, ln, lns, low, mark, room, round, rows, tb, td, th, tr, ymd } from "./mark.ts";

const TW_ADDRESS = "106臺北市大安區和平東路一段10號5樓";
const CN_ADDRESS = "北京市朝阳区建国路88号3号楼1202室";

export const EAST: FormDoc[] = [
  form("tw-clinic", "tw", "zh-Hant", `<h1>晴光診所　初診病歷表</h1><p class="s">請以正楷填寫，標示 * 者為必填。</p>
<table class="g f">
${tr(td("姓　名*", "class='c sh' style='width:17%'"), tb({ l: "姓名", v: "張小明" }, "style='width:33%'"), td("身分證字號*", "class='c sh' style='width:17%'"), tb({ l: "身分證字號", v: "A123456789" }))}
${tr(td("出生日期*", "class='c sh'"), td(`民國${ymd({ l: "出生日期", v: "79|1|5" }, ["年", "月", "日"], 9)}`), td("性　別", "class='c sh'"), td(boxes("性別", ["男", "女"], "男")))}
${tr(td("聯絡電話", "class='c sh'"), tb({ l: "聯絡電話", v: "0912-345-678" }), td("電子郵件", "class='c sh'"), tb({ l: "電子郵件", v: "ming@example.com" }))}
${tr(td("通訊地址*", "class='c sh'"), tb({ l: "通訊地址", v: TW_ADDRESS }, "colspan='3'"))}
${tr(td("緊急聯絡人", "class='c sh'"), tb({ l: "緊急聯絡人" }), td("關係／電話", "class='c sh'"), tb({ l: "關係／電話" }))}
${tr(td("過去病史", "class='c sh'"), td(`${boxes("過去病史", ["無", "高血壓", "糖尿病", "心臟病", "氣喘"])} ${box("其他", { q: "過去病史" })}：${ln(28, { l: "其他" })}`, "colspan='3'"))}
${tr(td("藥物過敏", "class='c sh'"), td(`${boxes("藥物過敏", ["無"])} ${box("有", { q: "藥物過敏" })}，藥名：${ln(60, { l: "藥名" })}`, "colspan='3'"))}
${tr(td("本次就診原因", "class='c sh'"), tb({ l: "本次就診原因", m: 1 }, "colspan='3' style='height:26mm'"))}
</table>
<p style="margin-top:9mm">本人同意診所於醫療目的範圍內使用以上資料。</p>
<p style="margin-top:9mm">病患簽名：${ln(50, { l: "病患簽名", k: "signature" })}　　日期：${ln(40, { l: "日期", v: "民國115年12月24日" })}</p>`),

  form("tw-leave", "tw", "zh-Hant", `<h1>員 工 請 假 單</h1><p style="text-align:right">填單日期：${ymd({ l: "填單日期", v: "2026|12|24" })}</p>
<table class="g f">
${tr(td("申請人", "class='c' style='width:15%'"), tb({ l: "申請人", v: "張小明" }), td("員工編號", "class='c' style='width:15%'"), tb({ l: "員工編號" }), td("部門", "class='c' style='width:11%'"), tb({ l: "部門" }))}
${tr(td("假　別", "class='c'"), td(boxes("假別", ["事假", "病假", "特休", "公假", "婚假", "喪假"], undefined, mark) + ` ${mark("其他", { q: "假別" })}${low(8, { l: "其他" })}`, "colspan='5'"))}
${tr(td("請假期間", "class='c' rowspan='2'"), td(`自　${ymd({ l: "請假期間 自" })}　${room(9, { l: "時" })}時`, "colspan='3'"), td("合計", "class='c' rowspan='2'"), td(`${room(8, { l: "合計 天" })}天 ${room(6, { l: "合計 時" })}時`, "rowspan='2'"))}
${tr(td(`至　${ymd({ l: "請假期間 至" })}　${room(9, { l: "時" })}時`, "colspan='3'"))}
${tr(td("請假事由", "class='c'"), tb({ l: "請假事由", m: 1 }, "colspan='5' style='height:24mm'"))}
${tr(td("職務代理人", "class='c'"), tb({ l: "職務代理人" }, "colspan='2'"), td("代理人簽名", "class='c'"), tb({ l: "代理人簽名", k: "signature" }, "colspan='2'"))}
${tr(td("申請人簽章", "class='c' colspan='2'"), td("單位主管", "class='c' colspan='2'"), td("人事室", "class='c' colspan='2'"))}
${tr(tb({ l: "申請人簽章", k: "signature" }, "colspan='2' style='height:20mm'"), tb({ l: "單位主管" }, "colspan='2'"), tb({ l: "人事室" }, "colspan='2'"))}
</table>
<p class="s" style="margin-top:4mm">說明：請假應於三日前提出；病假超過三日者，須檢附證明文件。</p>`),

  form("tw-bank", "tw", "zh-Hant", `<h1>星河銀行　個人開戶申請書</h1>
<p>申請日期：中華民國${ymd({ l: "申請日期", v: "115|12|24" }, ["年", "月", "日"], 10, true)}　　　分行：${ln(30, { l: "分行" })}</p>
<h2>一、基本資料</h2>
<table class="g f">
${tr(td("中文姓名", "class='c' style='width:18%'"), tb({ l: "中文姓名", v: "張小明" }, "style='width:32%'"), td("英文姓名<br><span class='s'>（同護照）</span>", "class='c' style='width:18%'"), tb({ l: "英文姓名（同護照）", v: "CHANG, HSIAO-MING" }))}
${tr(td("身分證統一編號", "class='c'"), td(comb(10, { l: "身分證統一編號", v: "A123456789" }), "colspan='3'"))}
${tr(td("出生日期", "class='c'"), td(`民國 ${comb(3, { l: "出生日期 年", free: 1 })} 年 ${comb(2, { l: "出生日期 月", free: 1 })} 月 ${comb(2, { l: "出生日期 日", free: 1 })} 日`, "colspan='3'"))}
${tr(td("戶籍地址", "class='c'"), td(`${comb(3, { l: "郵遞區號", v: "106" }, 5.5)}${room(125, { l: "戶籍地址", v: "臺北市大安區和平東路一段10號5樓" })}`, "colspan='3'"))}
${tr(td("通訊地址", "class='c'"), td(`${box("同戶籍地址", { q: "通訊地址" })}`, "colspan='3'"))}
${tr(td("行動電話", "class='c'"), tb({ l: "行動電話", v: "0912-345-678" }), td("電子信箱", "class='c'"), tb({ l: "電子信箱", v: "ming@example.com" }))}
${tr(td("服務單位", "class='c'"), tb({ l: "服務單位", v: "晨光有限公司" }), td("職　稱", "class='c'"), tb({ l: "職稱", v: "工程師" }))}
${tr(td("教育程度", "class='c'"), td(boxes("教育程度", ["國中以下", "高中職", "專科", "大學", "研究所以上"]), "colspan='3'"))}
</table>
<h2>二、申請項目</h2>
<p>${boxes("申請項目", ["新臺幣活期儲蓄存款", "外幣存款", "金融卡", "網路銀行"])}</p>
<p style="margin-top:7mm">申請人簽名：${ln(55, { l: "申請人簽名", k: "signature" })}</p>
<h2>以下由銀行填寫</h2>
<table class="g f">${tr(td("經辦", "class='c' style='width:12%'"), tb({ l: "經辦" }), td("覆核", "class='c' style='width:12%'"), tb({ l: "覆核" }), td("主管", "class='c' style='width:12%'"), tb({ l: "主管" }))}</table>`, "h2{margin:4mm 0 1.5mm}.f td{height:9mm}"),

  form("tw-school", "tw", "zh-Hant", `<h1>青田國民小學　課後社團報名表</h1>
<p>學生姓名：${ln(45, { l: "學生姓名" })}　班級：${ln(12, { l: "年", free: 1 })}年${ln(12, { l: "班", free: 1 })}班　座號：${ln(15, { l: "座號" })}</p>
<p>性別：${boxes("性別", ["男", "女"], undefined, mark)}　　出生日期：${ln(48, { l: "出生日期" })}</p>
<p>參加社團：${boxes("參加社團", ["桌球", "圍棋", "直笛", "美術", "程式設計"], undefined, mark)}</p>
<p>家長姓名：${ln(45, { l: "家長姓名" })}　與學生關係：${ln(28, { l: "與學生關係" })}</p>
<p>家長電話：${ln(50, { l: "家長電話" })}　緊急聯絡電話：${ln(45, { l: "緊急聯絡電話" })}</p>
<p>健康狀況（過敏、氣喘等請註明）：</p>${lns(3, { l: "健康狀況（過敏、氣喘等請註明）" })}
<p style="margin-top:8mm;border-top:.3mm dashed #333;padding-top:6mm;text-align:center;font-size:14pt">家長同意書</p>
<p style="line-height:2.3">茲同意本人子女${ln(35, { l: "茲同意本人子女" })}參加貴校辦理之課後社團，並願意配合相關規定，準時接送。</p>
<p>家長簽章：${ln(50, { l: "家長簽章", k: "signature" })}　　${ymd({ l: "日期", free: 1 })}</p>`, "p{margin:0 0 5.5mm}"),

  form("tw-lease", "tw", "zh-Hant", `<h1>房屋租賃契約書</h1><div style="line-height:2.25">
<p>立契約書人　出租人：${ln(42, { l: "出租人" })}（以下簡稱甲方）<br>　　　　　　承租人：${ln(42, { l: "承租人", v: "張小明" })}（以下簡稱乙方）</p>
<p>茲為房屋租賃事宜，雙方同意訂立條款如下：</p>
<p>第一條　房屋所在地：${ln(110, { l: "房屋所在地" })}</p>
<p>第二條　租賃期間：自民國${ymd({ l: "租賃期間 自" }, ["年", "月", "日"], 11, true)}起至民國${ymd({ l: "至" }, ["年", "月", "日"], 11, true)}止。</p>
<p>第三條　租金：每月新臺幣${ln(30, { l: "租金" })}元整，乙方應於每月${ln(12, { l: "乙方應於每月" })}日前給付。</p>
<p>第四條　押金：新臺幣${ln(30, { l: "押金" })}元整，於租期屆滿交還房屋時無息返還。</p>
<p>第五條　乙方應以善良管理人之注意使用房屋，非經甲方同意不得轉租或為營業使用。</p></div>
<table style="margin-top:4mm" class="nl">
${tr(td(`甲方（出租人）：${ln(38, { l: "甲方（出租人）", k: "signature", free: 1 })}`), td(`乙方（承租人）：${ln(38, { l: "乙方（承租人）", k: "signature", free: 1 })}`))}
${tr(td(`身分證字號：${ln(45, { l: "身分證字號", s: "甲方（出租人）" })}`), td(`身分證字號：${ln(45, { l: "身分證字號", s: "乙方（承租人）", v: "A123456789" })}`))}
${tr(td(`聯絡電話：${ln(49, { l: "聯絡電話", s: "甲方（出租人）" })}`), td(`聯絡電話：${ln(49, { l: "聯絡電話", s: "乙方（承租人）", v: "0912-345-678" })}`))}
</table>
<p style="text-align:center;margin-top:8mm;letter-spacing:.3em">中華民國${ymd({ l: "中華民國", v: "115|12|24" }, ["年", "月", "日"], 14)}</p>`, ".nl td{padding:2.5mm 0}"),

  form("tw-permit", "tw", "zh-Hant", `<h1>文件影本申請書</h1>
<p>受文者：青田區公所</p>
<p>申　請　人：${dots(46, { l: "申請人", v: "張小明" })}　　出生年月日：${dots(36, { l: "出生年月日", v: "民國79年1月5日" })}</p>
<p>身分證字號：${dots(46, { l: "身分證字號", v: "A123456789" })}　　電　　話：${dots(40, { l: "電話", v: "0912-345-678" })}</p>
<p>戶籍地址：${dots(130, { l: "戶籍地址", v: TW_ADDRESS })}</p>
<p>代　理　人：${dots(46, { l: "代理人" })}　　代理人電話：${dots(36, { l: "代理人電話" })}</p>
<p>申請文件名稱：${dots(120, { l: "申請文件名稱" })}</p>
<p>申請份數：${dots(16, { l: "申請份數" })}份　　用途：${mark("自行參考", { q: "用途" })}　${mark("訴訟", { q: "用途" })}　${mark("其他", { q: "用途" })}${dots(30, { l: "其他" })}</p>
<p style="margin-top:12mm">此致　　青田區公所</p>
<p style="margin-top:8mm;text-align:right">申請人：${ln(45, { l: "申請人", k: "signature", free: 1 })}（簽章）</p>
<p style="text-align:center;margin-top:12mm">中　華　民　國${ymd({ l: "中華民國", v: "115|12|24" }, ["年", "月", "日"], 16)}</p>`, "p{margin:0 0 6mm}", { serif: true, size: "12pt" }),

  form("tw-event", "tw", "zh-Hant", `<h1>秋季健行活動報名表</h1><p style="text-align:center">活動日期：115 年 11 月 7 日（星期六）　集合地點：青田捷運站 2 號出口</p>
<div style="line-height:2.6;margin-top:6mm"><div>姓　　名：${room(55, { l: "姓名", v: "張小明" })}性　別：${boxes("性別", ["男", "女"], "男", (l, m) => mark(l, m, "○"))}</div>
<div>生　　日：${room(75, { l: "生日", v: "1990年1月5日" })}手　機：${room(40, { l: "手機", v: "0912-345-678" })}</div>
<div>身分證字號：${room(70, { l: "身分證字號", v: "A123456789" })}（保險用）</div>
<div>用　　餐：${boxes("用餐", ["葷食", "素食", "自備"], undefined, (l, m) => mark(l, m, "○"))}</div>
<div>Ｔ恤尺寸：${boxes("Ｔ恤尺寸", ["S", "M", "L", "XL"], undefined, (l, m) => mark(l, m, "○"))}</div>
<div>同行人數：${round(14, { l: "同行人數" })}人</div>
<div>緊急聯絡人：${room(55, { l: "緊急聯絡人" })}電　話：${room(45, { l: "電話" })}</div></div>
<p style="margin-top:8mm">注意事項：</p><p class="s">1. 名額五十名，額滿為止。<br>2. 請自備飲水、雨具與個人藥品。<br>3. 遇颱風警報發布則延期，另行通知。</p>`),

  form("tw-proxy", "tw", "zh-Hant", `<h1>委 託 書</h1><div style="font-size:13pt;line-height:2.6"><p>　　本人${ln(38, { l: "本人", v: "張小明" })}因故無法親自辦理${ln(60, { l: "因故無法親自辦理" })}，特委託${ln(38, { l: "特委託" })}先生／女士代為辦理，如有虛偽不實，願負法律責任。</p></div>
<table class="g f" style="margin-top:6mm">
${tr(td("", "style='width:14%'"), th("姓　名", "class='c'"), th("身分證字號", "class='c'"), th("電　話", "class='c'"), th("簽　章", "class='c'"))}
${tr(td("委託人", "class='c b'"), tb({ l: "姓名", s: "委託人", v: "張小明" }), tb({ l: "身分證字號", s: "委託人", v: "A123456789" }), tb({ l: "電話", s: "委託人", v: "0912-345-678" }), tb({ l: "簽章", s: "委託人", k: "signature" }))}
${tr(td("受託人", "class='c b'"), tb({ l: "姓名", s: "受託人" }), tb({ l: "身分證字號", s: "受託人" }), tb({ l: "電話", s: "受託人" }), tb({ l: "簽章", s: "受託人", k: "signature" }))}
</table><p style="text-align:center;margin-top:16mm;font-size:13pt">中華民國${ymd({ l: "中華民國", v: "115|12|24" }, ["年", "月", "日"], 16)}</p>`, ".f td,.f th{height:14mm}", { serif: true }),

  form("cn-register", "cn", "zh-Hans", `<h1>员工信息登记表</h1><p class="s">填表日期：${ymd({ l: "填表日期", v: "2026|12|24" })}</p>
<table class="g f">
${tr(td("姓名", "class='c' style='width:13%'"), tb({ l: "姓名", v: "李华" }, "style='width:17%'"), td("性别", "class='c' style='width:10%'"), tb({ l: "性别", v: "女" }, "style='width:12%'"), td("出生日期", "class='c' style='width:13%'"), tb({ l: "出生日期", v: "1988年6月15日" }), `<td rowspan="4" class="c s" style="width:15%"${` data-b='{"l":"照片","free":1}'`}>贴<br>照<br>片<br>处</td>`)}
${tr(td("民族", "class='c'"), tb({ l: "民族" }), td("籍贯", "class='c'"), tb({ l: "籍贯", free: 1 }), td("政治面貌", "class='c'"), tb({ l: "政治面貌" }))}
${tr(td("身份证号", "class='c'"), tb({ l: "身份证号", v: "110199198806150024" }, "colspan='3'"), td("婚姻状况", "class='c'"), tb({ l: "婚姻状况" }))}
${tr(td("手机号码", "class='c'"), tb({ l: "手机号码", v: "13800138000" }, "colspan='3'"), td("学历", "class='c'"), tb({ l: "学历" }))}
${tr(td("现住址", "class='c'"), tb({ l: "现住址", v: CN_ADDRESS }, "colspan='4'"), td("邮编", "class='c'"), tb({ l: "邮编" }))}
${tr(td("电子邮箱", "class='c'"), tb({ l: "电子邮箱", v: "lihua@example.com" }, "colspan='3'"), td("微信号", "class='c'"), tb({ l: "微信号" }, "colspan='2'"))}
${tr(td("紧急联系人", "class='c'"), tb({ l: "紧急联系人" }, "colspan='2'"), td("关系", "class='c'"), tb({ l: "关系" }), td("电话", "class='c'"), tb({ l: "电话", s: "紧急联系人" }))}
${tr(td("家庭成员", "class='c' rowspan='4'"), td("姓名", "class='c'"), td("关系", "class='c'"), td("工作单位", "class='c' colspan='2'"), td("联系电话", "class='c' colspan='2'"))}
${rows(3, () => tr(tb({ l: "姓名", s: "家庭成员" }), tb({ l: "关系", s: "家庭成员" }), tb({ l: "工作单位", s: "家庭成员" }, "colspan='2'"), tb({ l: "联系电话", s: "家庭成员" }, "colspan='2'")))}
${tr(td("本人承诺以上信息真实、准确。如有虚假，愿承担相应责任。", "colspan='4'"), td("本人签名", "class='c'"), tb({ l: "本人签名", k: "signature" }, "colspan='2'"))}
</table>`),

  form("cn-leave", "cn", "zh-Hans", `<h1>请 假 条</h1><div style="line-height:2.6;font-size:13pt">
<p>尊敬的${ln(28, { l: "尊敬的" })}老师：</p>
<p>　　我是${ln(30, { l: "我是", free: 1 })}班学生${ln(30, { l: "学生", free: 1 })}，因${ln(70, { l: "因" })}，需请假${ln(12, { l: "需请假" })}天，自${ymd({ l: "自" }, ["年", "月", "日"], 13, true)}至${ymd({ l: "至" }, ["年", "月", "日"], 13, true)}。请假期间本人将注意安全，返校后及时补习功课。望批准。</p>
<p style="text-align:right">请假人：${ln(38, { l: "请假人", v: "李华" })}</p><p style="text-align:right">家长签字：${ln(38, { l: "家长签字", k: "signature" })}</p><p style="text-align:right">${ymd({ l: "日期", free: 1 }, ["年", "月", "日"], 14)}</p></div>`, "", { serif: true }),

  form("cn-bank", "cn", "zh-Hans", `<h1>个人账户业务申请表</h1>
<table class="g f">
${tr(td("申请人信息", "class='c b' rowspan='5' style='width:8%;'"), td("姓名", "class='c' style='width:15%'"), tb({ l: "姓名", v: "李华" }), td("国籍", "class='c' style='width:12%'"), tb({ l: "国籍", v: "中国" }))}
${tr(td("证件类型", "class='c'"), td(boxes("证件类型", ["居民身份证", "护照", "其他"], undefined, mark), "colspan='3'"))}
${tr(td("证件号码", "class='c'"), td(comb(18, { l: "证件号码", v: "110199198806150024" }, 6), "colspan='3'"))}
${tr(td("手机号码", "class='c'"), td(comb(11, { l: "手机号码", v: "13800138000" }, 6), "colspan='3'"))}
${tr(td("联系地址", "class='c'"), tb({ l: "联系地址", v: CN_ADDRESS }, "colspan='3'"))}
${tr(td("代理人信息", "class='c b' rowspan='2'"), td("姓名", "class='c'"), tb({ l: "姓名", s: "代理人信息" }), td("电话", "class='c'"), tb({ l: "电话", s: "代理人信息" }))}
${tr(td("证件号码", "class='c'"), td(comb(18, { l: "证件号码", s: "代理人信息" }, 6), "colspan='3'"))}
${tr(td("办理业务", "class='c b'"), td(boxes("办理业务", ["开户", "销户", "挂失", "改密", "开通手机银行"], undefined, mark), "colspan='4'"))}
${tr(td("申请人签名", "class='c b' colspan='2'"), tb({ l: "申请人签名", k: "signature" }), td("日期", "class='c'"), td(ymd({ l: "日期", v: "2026|12|24" }, ["年", "月", "日"], 10)))}
${tr(td("银行填写", "class='c b' colspan='2'"), tb({ l: "银行填写" }, "colspan='3' style='height:20mm'"))}
</table>`, ".f td{height:12mm}"),

  form("cn-visit", "cn", "zh-Hans", `<h1>来访人员登记表</h1><p>单位：${ln(60, { l: "单位", free: 1 })}</p>
<table class="g f">${tr(...["序号", "来访日期", "姓名", "联系电话", "来访事由", "进入时间", "离开时间"].map((t) => th(t, "class='c'")))}
${rows(12, (i) => tr(td(String(i + 1), "class='c'"), ...["来访日期", "姓名", "联系电话", "来访事由", "进入时间", "离开时间"].map((l) => tb({ l }))))}</table>`),

  form("cn-order", "cn", "zh-Hans", `<h1>办公用品订购单</h1>
<p>订购部门：${ln(45, { l: "订购部门" })}　联系人：${ln(35, { l: "联系人", free: 1 })}　电话：${ln(38, { l: "电话", free: 1 })}</p>
<table class="g f">${tr(...["编号", "品名", "规格", "单价（元）", "订购数量", "备注"].map((t) => th(t, "class='c sh'")))}
${[["A101", "复印纸", "A4 70克 500张/包", "24.00"], ["A102", "中性笔", "0.5毫米 黑色", "2.50"], ["A205", "文件夹", "A4 蓝色", "6.80"], ["B011", "订书钉", "24/6", "1.90"], ["B032", "便利贴", "76×76毫米", "4.20"], ["C007", "白板笔", "红/蓝/黑", "3.60"]].map((r) => tr(td(r[0]!, "class='c'"), td(r[1]!), td(r[2]!), td(r[3]!, "class='r'"), tb({ l: "订购数量" }), tb({ l: "备注" }))).join("")}</table>
<p style="margin-top:6mm">部门负责人签字：${ln(45, { l: "部门负责人签字", k: "signature" })}　　日期：${ymd({ l: "日期", free: 1 })}</p>`),

  form("ja-moushikomi", "jp", "ja", `<h1>会員申込書</h1><p style="text-align:right">申込日　${ymd({ l: "申込日", v: "2026|12|24" })}</p>
<table class="g f">
${tr(td("フリガナ", "class='c s' style='width:20%'"), tb({ l: "フリガナ" }), td("性別", "class='c' style='width:12%'"), td(boxes("性別", ["男", "女"], "男", mark), "style='width:26%'"))}
${tr(td("氏　名", "class='c'"), tb({ l: "氏名", v: "山田 太郎" }), td("印", "class='c' colspan='2' data-b='{\"l\":\"印\",\"free\":1}'"))}
${tr(td("生年月日", "class='c'"), td(`西暦${ymd({ l: "生年月日", v: "1985|4|12" }, ["年", "月", "日"], 13)}生`, "colspan='3'"))}
${tr(td("ご住所", "class='c'"), td(`〒${comb(3, { l: "郵便番号", free: 1 }, 5)}－${comb(4, { l: "郵便番号", free: 1 }, 5)}<div${` data-b='${JSON.stringify({ l: "ご住所", v: "東京都渋谷区渋谷1-2-3 サンプルハイツ405" })}'`} style="height:9mm"></div>`, "colspan='3' style='height:20mm'"))}
${tr(td("電話番号", "class='c'"), tb({ l: "電話番号", v: "090-1234-5678" }), td("職業", "class='c'"), tb({ l: "職業", v: "会社員" }))}
${tr(td("メールアドレス", "class='c'"), tb({ l: "メールアドレス", v: "taro@example.jp" }, "colspan='3'"))}
${tr(td("ご希望のコース", "class='c'"), td(boxes("ご希望のコース", ["月会員", "年会員", "家族会員"], undefined, mark), "colspan='3'"))}
${tr(td("緊急連絡先", "class='c'"), td(`氏名：${room(45, { l: "氏名", s: "緊急連絡先" })}電話：${room(45, { l: "電話", s: "緊急連絡先" })}`, "colspan='3'"))}
</table><p style="margin-top:5mm" class="s">※ご記入いただいた個人情報は、会員サービスのご案内にのみ使用いたします。</p>
<p style="margin-top:8mm">会員規約に同意のうえ、申し込みます。　　ご署名${ln(55, { l: "ご署名", k: "signature" })}</p>`, ".f td{height:12mm}"),

  form("ja-kesseki", "jp", "ja", `<h1>欠 席 届</h1><div style="line-height:2.5;font-size:12pt"><p style="text-align:right">${ymd({ l: "日付", free: 1 }, ["年", "月", "日"], 13)}</p><p>青葉小学校長　殿</p>
<p style="margin-left:80mm">住所${ln(68, { l: "住所", v: "東京都渋谷区渋谷1-2-3 サンプルハイツ405" })}<br>保護者氏名${ln(56, { l: "保護者氏名" })}<br>電話番号${ln(60, { l: "電話番号", free: 1 })}</p>
<p>下記の理由により欠席いたしますので、お届けします。</p><p style="text-align:center">記</p>
<p>１．児童氏名　${ln(60, { l: "児童氏名" })}　（${room(9, { l: "年", free: 1 })}年${room(9, { l: "組", free: 1 })}組）</p>
<p>２．欠席期間　${ymd({ l: "欠席期間" }, ["年", "月", "日"], 12)}　から　${ymd({ l: "から" }, ["年", "月", "日"], 12)}　まで</p><p>３．欠席理由</p></div>${lns(4, { l: "欠席理由" })}`, "", { serif: true }),

  form("ko-sincheong", "kr", "ko", `<h1>회원 가입 신청서</h1>
<table class="g f">
${tr(td("성명", "class='c sh' style='width:16%'"), tb({ l: "성명", v: "김민수" }, "style='width:34%'"), td("생년월일", "class='c sh' style='width:16%'"), tb({ l: "생년월일", v: "1992.09.30" }))}
${tr(td("성별", "class='c sh'"), td(boxes("성별", ["남", "여"], "남")), td("국적", "class='c sh'"), tb({ l: "국적", v: "대한민국" }))}
${tr(td("주소", "class='c sh'"), tb({ l: "주소", v: "서울특별시 강남구 테헤란로 123, 101동 202호" }, "colspan='3'"))}
${tr(td("휴대전화", "class='c sh'"), tb({ l: "휴대전화", v: "010-1234-5678" }), td("이메일", "class='c sh'"), tb({ l: "이메일", v: "minsu@example.kr" }))}
${tr(td("가입 경로", "class='c sh'"), td(boxes("가입 경로", ["인터넷", "지인 소개", "광고", "기타"]), "colspan='3'"))}
${tr(td("비상 연락처", "class='c sh'"), td(`성명: ${room(45, { l: "성명", s: "비상 연락처" })}전화: ${room(40, { l: "전화", s: "비상 연락처" })}`, "colspan='3'"))}
</table><p style="margin-top:7mm">위와 같이 신청합니다.</p><p style="text-align:center;margin-top:8mm">${ymd({ l: "날짜", free: 1 }, ["년", "월", "일"], 14)}</p>
<p style="text-align:right;margin-top:8mm">신청인: ${ln(45, { l: "신청인", k: "signature", free: 1 })} (서명)</p>`),

  form("exam-zh", "cn", "zh-Hans", `<h1>四年级数学练习（三）</h1><p>班级：${ln(28, { l: "班级" })}　姓名：${ln(32, { l: "姓名", free: 1 })}　得分：${ln(22, { l: "得分" })}</p>
<h2>一、填空题</h2><p>1. 把12个苹果平均分给4个小朋友，每人分得${ln(18, { l: "1", free: 1 })}个。</p><p>2. 一个长方形长8厘米，宽5厘米，周长是${ln(20, { l: "2", free: 1 })}厘米。</p>
<h2>二、判断题</h2><p>1. 所有的偶数都能被2整除。${round(9, { l: "1", free: 1 })}</p><p>2. 平行四边形有无数条对称轴。${round(9, { l: "2", free: 1 })}</p><p>3. 0除以任何数都得0。${round(9, { l: "3", free: 1 })}</p>
<h2>三、解答题</h2><p>1. 小明家离学校1200米，他每分钟走60米，几分钟能走到学校？</p>${lns(3, { l: "解答", free: 1 })}<p style="margin-top:4mm">2. 一本书有240页，已经看了三分之一，还剩多少页？</p>${lns(3, { l: "解答", free: 1 })}`, "p{line-height:2.1}", { serif: true }),

  form("tw-expense", "tw", "zh-Hant", `<h1>費用報銷單</h1><p>報銷人：${low(20, { l: "報銷人", v: "張小明" })}　　部門：${low(18, { l: "部門" })}　　日期：${low(16, { l: "日期", v: "2026年12月24日" })}</p>
<table class="g f">${tr(...["日期", "摘要", "類別", "單據張數", "金額"].map((t) => th(t, "class='c sh'")))}
${rows(7, () => tr(...["日期", "摘要", "類別", "單據張數", "金額"].map((l) => tb({ l }))))}
${tr(td("合　計", "colspan='4' class='c b'"), tb({ l: "合計" }))}</table>
<p style="margin-top:4mm">付款方式：${boxes("付款方式", ["現金", "匯款"])}　銀行帳號：${low(32, { l: "銀行帳號" })}</p>
<table class="g f" style="margin-top:4mm">${tr(...["申請人", "部門主管", "會計", "總經理"].map((t) => th(t, "class='c'")))}${tr(...["申請人", "部門主管", "會計", "總經理"].map((l) => tb({ l, free: 1 }, "style='height:18mm'")))}</table>`),

  form("tw-boxed", "tw", "zh-Hant", `<h1>圖書館借閱證申請表</h1>
<table class="g">${tr(bl("姓名", { l: "姓名", v: "張小明" }, "style='width:50%'"), bl("身分證字號", { l: "身分證字號", v: "A123456789" }))}
${tr(bl("出生年月日（民國）", { l: "出生年月日（民國）", v: "79年1月5日" }), bl("行動電話", { l: "行動電話", v: "0912-345-678" }))}
${tr(bl("通訊地址（請填郵遞區號）", { l: "通訊地址（請填郵遞區號）", v: TW_ADDRESS }, "colspan='2'"))}
${tr(bl("電子信箱", { l: "電子信箱", v: "ming@example.com" }), bl("法定代理人姓名（未滿十八歲者填寫）", { l: "法定代理人姓名（未滿十八歲者填寫）" }))}
</table>
<p style="margin-top:6mm">通知方式：${boxes("通知方式", ["簡訊", "電子郵件", "不需通知"])}</p>
<p style="margin-top:8mm">申請人簽名${ln(60, { l: "申請人簽名", k: "signature" })}</p>
<table class="g f" style="margin-top:10mm"><tr class="sh"><td colspan="4" class="b">館員填寫</td></tr>${tr(td("證號", "style='width:15%'"), tb({ l: "證號" }), td("經辦人", "style='width:15%'"), tb({ l: "經辦人" }))}</table>`),
];
