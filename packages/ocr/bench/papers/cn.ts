/** Papers from mainland China. */
import { cnId, grid, kv, mrz, paper as make, ps, seal, two, uscc, TIGHT, type Paper, type PaperLook, type PaperType, type Truth } from "./common.ts";

const paper = (id: string, type: PaperType, look: PaperLook, body: string, truth: Truth, more: Pick<Paper, "also" | "open" | "names" | "mode"> = {}): Paper => make(`cn-${id}`, type, "CN", look, body, truth, more);

const SELLER = uscc("MA00AAAA1");
const BUYER = uscc("MA00BBBB2");
const ID = cnId("110105", "1949-12-31", "002");
const ID2 = cnId("110105", "1990-06-18", "004");
const CHN = ["CHN", "中国", "中华人民共和国", "China"];
const red = (s: string, mm: number, right: string, top: string): string => `<div style="position:absolute;right:${right};top:${top};opacity:.8">${seal(s, mm)}</div>`;

export const cn: Paper[] = [
  // --- shops ---------------------------------------------------------------
  paper("receipt-till", "receipt", { size: [58, 150], font: "8pt" },
    '<h1>福多多便利店</h1><p class="c">（示范路店）</p><p>小票号：20261203-0118</p><p>收银员：08　机号：02</p><p>时间：2026-12-03 19:26:41</p><hr>' + grid(["品名", ">数量", ">金额"], [["纯牛奶250ml*12", 1, "49.90"], ["苹果 1.254kg", 1, "12.54"], ["抽纸3层*6包", 1, "19.90"], ["购物袋", 1, "0.30"]], "") + "<hr>" +
      kv([["合计件数", "4"], ["应收金额", "82.64"], ["优惠金额", "-2.64"], ["实收金额", "<b>80.00</b>"], ["支付方式", "微信支付"]]) + "<p>交易单号 4200001234202612030001</p><p class='c'>谢谢惠顾　欢迎下次光临</p><p class='c'>请保留小票，七日内凭票退换</p>",
    { vendor: ["福多多便利店", "福多多便利店（示范路店）"], date: "2026-12-03", total: "80 CNY", currency: "CNY", paymentMethod: "WeChat Pay" }, { open: ["returnBy"] }),
  paper("receipt-restaurant", "receipt", { size: [80, 170] },
    '<p class="c big">老街小面馆</p><p class="c">结账单</p>' + two("桌号：12", "人数：3") + "<p>开台时间：2026/12/11 12:05</p><p>结账时间：2026/12/11 12:58</p><hr>" + grid(["菜品", ">数量", ">单价", ">小计"], [["牛肉面（大）", 2, "26.00", "52.00"], ["凉拌黄瓜", 1, "12.00", "12.00"], ["酸梅汤", 3, "6.00", "18.00"], ["煎蛋", 2, "3.00", "6.00"]], "") + "<hr>" +
      kv([["消费合计：", "88.00"], ["餐具费：", "3.00"], ["折扣：", "-9.10"], ["应付：", '<b class="big">¥81.90</b>'], ["支付宝：", "81.90"]]) + '<p class="c">地址：杭州市示范区老街 18 号</p><p class="c">订座电话：0571-0000-1234</p>',
    { vendor: "老街小面馆", date: "2026-12-11", total: "81.9 CNY", currency: "CNY", paymentMethod: "Alipay" }),
  paper("receipt-taxi", "receipt", { size: [57, 130], font: "8.5pt" },
    '<p class="c">示范市出租汽车专用发票</p><p class="c b">发票联</p>' + kv([["发票代码", "133010000001"], ["发票号码", "00417826"], ["单位", "示范出租汽车公司"], ["电话", "0571-00000001"], ["车号", "浙A·T0000"], ["日期", "2026-12-09"], ["上车", "08:12"], ["下车", "08:39"], ["单价", "2.50元"], ["里程", "11.3km"], ["等候", "00:04:10"], ["金额", "<b>¥36.00元</b>"], ["燃油附加费", "0.00元"], ["卡号", "------"]]),
    { vendor: ["示范出租汽车公司"], date: "2026-12-09", total: "36 CNY", currency: "CNY" }, { also: { invoice: { invoiceNumber: ["00417826"], issuer: ["示范出租汽车公司"], issueDate: "2026-12-09", amount: "36 CNY", currency: "CNY" } }, open: ["status", "vendor"] }),
  paper("receipt-train", "receipt", { size: [86, 54], font: "9pt", padding: "3mm 5mm" },
    two("<p class='s'>发票号码:26339110001234567890</p>", "<p class='s'>开票日期:2026年12月14日</p>") + '<p class="c s">电子发票（铁路电子客票）</p>' + '<div class="two" style="margin-top:2mm"><p class="big">示范东站</p><p class="c">G0000<br>———→</p><p class="big">明海南站</p></div>' + two("<p>2026年12月13日　09:05开</p>", "<p>05车12F号　二等座</p>") + "<p>票价:￥<b>219.50</b></p><p>1101051990****0043　李小雨</p><p class='s'>购买方名称:示范信息技术有限公司</p>",
    { vendor: [], date: ["2026-12-13", "2026-12-14"], total: "219.5 CNY", currency: "CNY" }, { also: { invoice: { invoiceNumber: "26339110001234567890", recipient: "示范信息技术有限公司", issueDate: "2026-12-14", amount: "219.5 CNY", currency: "CNY" } }, open: ["vendor", "issuer", "status"] }),
  paper("receipt-pay", "receipt", { size: [75, 150], font: "10pt", padding: "10mm 6mm" },
    '<p class="c">转账成功</p><p class="c" style="font-size:22pt;font-weight:700;margin:4mm 0">-¥1,280.00</p><hr>' + kv([["商品", "羽毛球馆年卡"], ["商户全称", "明海示范体育文化有限公司"], ["支付时间", "2026年12月6日 20:13:55"], ["支付方式", "招行储蓄卡(4417)"], ["交易单号", "4200002026120600001234"], ["商户单号", "DEMO2026120600417"]]),
    { vendor: "明海示范体育文化有限公司", date: "2026-12-06", total: "1280 CNY", currency: "CNY", cardLast4: "4417" }, { open: ["paymentMethod"] }),
  paper("receipt-handwritten", "receipt", { size: [185, 90], font: "12pt", padding: "8mm 12mm" },
    '<h1 style="letter-spacing:10mm">收　据</h1>' + two("<p>№ 0004417</p>", "<p><span class='hwc'>2026</span> 年 <span class='hwc'>12</span> 月 <span class='hwc'>8</span> 日</p>") + "<p>今收到　<span class='hwc'>李小雨</span></p><p>交　来　<span class='hwc'>房屋押金</span></p><p>金额（大写）<span class='hwc'>叁仟伍佰元整</span>　　¥ <span class='hwc'>3500.00</span></p>" + two("<p>收款单位（盖章）：<span class='hwc'>明海安居房产中介部</span></p>", "<p>收款人：<span class='hwc'>赵强</span></p>"),
    { vendor: ["明海安居房产中介部", "赵强"], date: "2026-12-08", total: "3500 CNY", currency: "CNY" }),

  // --- invoices ------------------------------------------------------------
  paper("invoice-digital", "invoice", { size: [210, 140], font: "9pt", padding: "7mm 10mm" },
    '<div class="two"><p></p><h1 style="color:#8a4a2a;font-size:16pt">电子发票（普通发票）</h1><p class="s">发票号码：26332000000012345678<br>开票日期：2026年12月02日</p></div>' +
      `<table class="g"><tr><td style="width:6mm">购买方信息</td><td>名称：明海示范科技有限公司<br>统一社会信用代码/纳税人识别号：${BUYER}</td><td style="width:6mm">销售方信息</td><td>名称：示范办公用品有限公司<br>统一社会信用代码/纳税人识别号：${SELLER}</td></tr></table>` +
      grid(["项目名称", "规格型号", "单位", ">数量", ">单价", ">金额", ">税率/征收率", ">税额"], [["*纸制品*复印纸", "A4 70g", "箱", 5, "123.89380531", "619.47", "13%", "80.53"], ["*文具*签字笔", "0.5mm", "盒", 8, "17.69911504", "141.59", "13%", "18.41"], ["合　　计", "", "", "", "", "¥761.06", "", "¥98.94"]]) +
      grid(["", ""], [["价税合计（大写）　⊗捌佰陆拾圆整", "（小写）¥860.00"]]) + "<p>备注：</p><p>开票人：周敏</p>",
    { invoiceNumber: "26332000000012345678", issuer: "示范办公用品有限公司", recipient: "明海示范科技有限公司", issueDate: "2026-12-02", amount: "860 CNY", currency: "CNY" }, { open: ["status"] }),
  paper("invoice-vat", "invoice", { size: [240, 140], font: "9pt", padding: "7mm 12mm" },
    '<div class="two"><p>3300201130</p><h1 style="color:#8a4a2a">浙江增值税专用发票</h1><p>№ 00417826</p></div><p class="r">开票日期：2026年11月19日</p>' +
      `<table class="g"><tr><td style="width:6mm">购买方</td><td>名　　　称：明海示范科技有限公司<br>纳税人识别号：${BUYER}<br>地　址、电　话：明海市示范区创新路 9 号 0571-00000009<br>开户行及账号：示范银行明海支行 0000123412341234</td><td style="width:6mm">密码区</td><td class="mono" style="font-size:7pt">03*48&lt;/+1-2&gt;56*78<br>+90-12/34&gt;5&lt;6*7/8<br>9*0-1+2/3&lt;45&gt;67-89<br>12/34*5+6-7&gt;8&lt;90*1</td></tr></table>` +
      grid(["货物或应税劳务、服务名称", "规格型号", "单位", ">数量", ">单价", ">金额", ">税率", ">税额"], [["*信息技术服务*软件维护费", "", "次", 1, "18867.92", "18867.92", "6%", "1132.08"], ["合　　　计", "", "", "", "", "¥18867.92", "", "¥1132.08"]]) + grid(["", ""], [["价税合计（大写）　⊗贰万圆整", "（小写）¥20000.00"]]) +
      `<table class="g"><tr><td style="width:6mm">销售方</td><td>名　　　称：杭州云帆示范软件有限公司<br>纳税人识别号：${uscc("MA00CCCC3")}<br>地　址、电　话：杭州市示范区软件园 1 号 0571-00000010<br>开户行及账号：示范银行杭州支行 0000432143214321</td><td>备注</td></tr></table><p>收款人：钱多　　复核：孙丽　　开票人：周敏　　销售方：（章）</p>` + red("杭州云帆示范软件有限公司", 30, "28mm", "98mm"),
    { invoiceNumber: "00417826", issuer: "杭州云帆示范软件有限公司", recipient: "明海示范科技有限公司", issueDate: "2026-11-19", amount: "20000 CNY", currency: "CNY" }, { open: ["status"] }),

  // --- bills ---------------------------------------------------------------
  paper("bill-power", "bill", { size: "a5", font: "10pt" },
    '<h1>明海供电公司<br>电费通知单</h1>' + kv([["户号", "3301 0044 1700"], ["户名", "李小雨"], ["用电地址", "明海市示范区老街 18 号 2 幢 301 室"], ["电费年月", "2026年11月"], ["抄表周期", "2026.11.01-2026.11.30"]], "line") + grid(["示数类型", ">上次示数", ">本次示数", ">倍率", ">电量(千瓦时)"], [["总", "8412", "8651", "1", "239"], ["谷", "3120", "3204", "1", "84"]]) + grid(["电价类别", ">电量", ">单价", ">电费(元)"], [["居民峰", 155, "0.568", "88.04"], ["居民谷", 84, "0.288", "24.19"]]) + '<p class="big">应交电费：112.23 元</p><p>缴费截止日期：2026年12月25日</p><p class="s">客服热线 95598　请及时缴费，逾期将产生违约金。</p>',
    { institution: "明海供电公司", accountNumber: ["3301 0044 1700", "330100441700"], period: ["2026-11", "2026-11-01/2026-11-30"], amountDue: "112.23 CNY", dueDate: "2026-12-25" }),
  paper("bill-phone", "bill", { font: "10pt" },
    '<p class="big">示范通信集团明海分公司</p><h1>客户账单</h1>' + two(kv([["客户姓名", "李小雨"], ["手机号码", "13800000417"], ["计费周期", "2026年11月01日至11月30日"]]), kv([["打印时间", "2026-12-03 10:22"], ["客户星级", "四星"]])) + grid(["费用项目", ">金额（元）"], [["套餐及固定费", "128.00"], ["套餐外语音通信费", "3.60"], ["套餐外短信费", "0.20"], ["优惠及减免", "-30.00"], ["本期费用合计", "101.80"]]) + kv([["上期结余", "0.00"], ["本期应缴", '<b class="big">¥101.80</b>'], ["最晚缴费日", "2026年12月20日"]]),
    { institution: ["示范通信集团明海分公司", "示范通信集团"], accountNumber: "13800000417", period: ["2026-11", "2026-11-01/2026-11-30"], amountDue: "101.8 CNY", dueDate: "2026-12-20" }),
  paper("bill-card", "bill", { font: "10pt" },
    '<h1>示范银行信用卡对账单</h1><p class="c">Credit Card Statement</p>' + two(ps("尊敬的 李小雨 女士：", "您 2026 年 12 月信用卡账单已出，请按时还款。"), kv([["账单日", "2026年12月05日"], ["本期到期还款日", "<b>2026年12月23日</b>"], ["本期应还金额", '<b class="big">￥4,386.75</b>'], ["最低还款额", "￥438.68"], ["信用额度", "￥50,000.00"]])) +
      grid(["交易日", "记账日", "交易说明", ">人民币金额", "卡号后四位"], [["11/08", "11/09", "网上还款", "-2,105.30", "4417"], ["11/12", "11/13", "福多多便利店", "80.00", "4417"], ["11/19", "11/20", "示范铁路售票", "219.50", "4417"], ["11/26", "11/27", "蔚蓝航空", "3,920.00", "4417"], ["12/01", "12/02", "老街小面馆", "167.25", "4417"]]),
    { institution: ["示范银行", "示范银行信用卡"], amountDue: "4386.75 CNY", dueDate: "2026-12-23" }, { also: { bank_statement: { bank: ["示范银行"], accountLast4: "4417" } }, open: ["accountNumber", "period", "openingBalance", "closingBalance"] }),
  paper("bill-property", "bill", { size: "a5", font: "11pt" },
    '<h1>金桂花园物业服务中心<br>缴费通知单</h1><p>尊敬的 2 幢 301 室业主：</p><p>您户 2026 年第四季度（10 月 1 日至 12 月 31 日）应缴费用如下：</p>' + grid(["收费项目", ">面积/数量", ">单价", ">金额（元）"], [["物业管理费", "89.5㎡", "2.20×3", "590.70"], ["公摊水电费", "", "", "45.00"], ["垃圾清运费", "3 个月", "8.00", "24.00"], ["合　计", "", "", "<b>659.70</b>"]]) + ps("请于 2026 年 12 月 31 日前至物业服务中心缴纳。", "联系电话：0571-00000033") + '<p class="r">金桂花园物业服务中心<br>2026 年 12 月 10 日</p>',
    { institution: "金桂花园物业服务中心", period: "2026-10-01/2026-12-31", amountDue: "659.7 CNY", dueDate: "2026-12-31" }, { open: ["accountNumber"] }),
  paper("bill-water", "bill", { size: [120, 160], font: "10pt" },
    '<h1>明海市自来水有限公司</h1><p class="c big">水费催缴单</p>' + kv([["用户编号：", "0088-41702"], ["用户名称：", "李小雨"], ["用水地址：", "老街 18 号 2 幢 301 室"], ["账　　期：", "2026年09月-2026年10月"], ["上期行度：", "512"], ["本期行度：", "538"], ["用水量：", "26 吨"], ["水费：", "65.00 元"], ["污水处理费：", "24.70 元"], ["应缴合计：", '<b class="big">89.70 元</b>'], ["缴费期限：", "2026年12月18日"]]),
    { institution: "明海市自来水有限公司", accountNumber: ["0088-41702", "008841702"], period: "2026-09/2026-10", amountDue: "89.7 CNY", dueDate: "2026-12-18" }, { open: ["period"] }),

  // --- bank, work, tax -----------------------------------------------------
  paper("statement-flow", "bank_statement", { font: "8.5pt", padding: "12mm 12mm" },
    '<h1>示范银行个人账户交易明细清单</h1>' + two(ps("户名：李小雨", "账号：6200 0000 0000 0004 417", "币种：人民币"), ps("起止日期：2026-11-01 至 2026-11-30", "打印日期：2026-12-02", "开户机构：示范银行明海支行")) +
      grid(["序号", "交易日期", "摘要", ">交易金额", ">账户余额", "对方户名"], [[1, "2026-11-03", "消费", "-86.40", "12,418.60", "福多多便利店"], [2, "2026-11-05", "电费", "-112.23", "12,306.37", "明海供电公司"], [3, "2026-11-10", "代发工资", "9,870.55", "22,176.92", "明海示范科技有限公司"], [4, "2026-11-12", "信用卡还款", "-2,105.30", "20,071.62", "李小雨"], [5, "2026-11-20", "转账汇款", "-3,500.00", "16,571.62", "张大川"], [6, "2026-11-21", "结息", "4.18", "16,575.80", ""], [7, "2026-11-28", "手机话费", "-101.80", "16,474.00", "示范通信集团"]]) + ps("本明细清单仅供客户对账使用，以银行系统记录为准。") + red("示范银行明海支行业务专用章", 32, "20mm", "118mm"),
    { bank: ["示范银行", "示范银行明海支行"], accountLast4: "4417", period: "2026-11-01/2026-11-30", closingBalance: "16474 CNY" }, { open: ["openingBalance"] }),
  paper("statement-check", "bank_statement", { font: "10pt" },
    '<h1>人民币活期存款账户对账单</h1><p class="c">2026 年 10 月</p>' + two(ps("开户行：明海农村示范商业银行老街支行", "账户名称：明海示范科技有限公司"), ps("账号：0000 1234 1234 1234", "上期余额：315,220.10")) + grid(["日期", "凭证号", "摘要", ">借方发生额", ">贷方发生额", ">余额"], [["10-09", "0031", "货款", "", "80,000.00", "395,220.10"], ["10-10", "0032", "代发工资", "126,480.00", "", "268,740.10"], ["10-15", "0033", "缴税", "18,206.44", "", "250,533.66"], ["10-26", "0034", "房租", "30,000.00", "", "220,533.66"], ["10-31", "", "手续费", "50.00", "", "220,483.66"]]) + '<p class="r">期末余额：220,483.66</p>',
    { bank: ["明海农村示范商业银行", "明海农村示范商业银行老街支行"], accountLast4: "1234", period: ["2026-10", "2026-10-01/2026-10-31"], openingBalance: "315220.1 CNY", closingBalance: "220483.66 CNY" }),
  paper("paystub", "pay_stub", { size: "a5w", font: "10pt" },
    '<h1>明海示范科技有限公司工资条</h1><p class="c">2026 年 11 月</p>' + grid(["姓名", "部门", ">基本工资", ">绩效工资", ">餐补", ">应发工资"], [["李小雨", "产品部", "9,000.00", "2,500.00", "400.00", "11,900.00"]]) + grid([">养老保险", ">医疗保险", ">失业保险", ">住房公积金", ">个人所得税", ">扣款合计", ">实发工资"], [["720.00", "180.00", "45.00", "1,080.00", "4.45", "2,029.45", "<b>9,870.55</b>"]]) + "<p>发放日期：2026-12-10　　工资属个人隐私，请勿外传。</p>",
    { employer: "明海示范科技有限公司", period: "2026-11", payDate: "2026-12-10", grossPay: "11900 CNY", netPay: "9870.55 CNY" }),
  paper("tax-record", "tax_form", { font: "10pt" },
    `<h1>个人所得税纳税记录</h1><p class="c">记录期间：2025年1月 - 2025年12月</p>` + two(ps("纳税人名称：李小雨", "身份证件类型：居民身份证", `身份证件号码：${ID2}`), ps("开具日期：2026年3月15日", "金额单位：元")) + grid(["申报日期", ">实缴（退）金额", "入（退）库日期", "所得项目", "税款所属期", "扣缴义务人", "备注"], [["2025.02.11", "38.10", "2025.02.12", "工资薪金所得", "2025.01", "明海示范科技有限公司", ""], ["2025.03.10", "41.25", "2025.03.11", "工资薪金所得", "2025.02", "明海示范科技有限公司", ""], ["2025.04.09", "41.25", "2025.04.10", "工资薪金所得", "2025.03", "明海示范科技有限公司", ""]]) + "<p>合计金额（大写）人民币壹佰贰拾元陆角整　　小写 ¥120.60</p>" + red("国家税务总局明海市税务局", 34, "22mm", "96mm"),
    { formType: ["个人所得税纳税记录"], taxYear: 2025, payer: "明海示范科技有限公司", amount: "120.6 CNY", taxpayerId: ID2 }),

  // --- insurance -----------------------------------------------------------
  paper("policy-traffic", "insurance_policy", { font: "9.5pt" },
    '<h1>机动车交通事故责任强制保险单（电子保单）</h1><p class="r">保险单号：PDZA202633010000004417</p>' + grid(["", "", "", ""], [["被保险人", "李小雨", "被保险人证件号码", ID2.replace(/.{8}$/, "********")], ["地　　址", "明海市示范区老街 18 号 2 幢 301 室", "联系电话", "138****0417"], ["号牌号码", "浙A·00000", "机动车种类", "客车"], ["厂牌型号", "示范牌 SF7000", "核定载客", "5 人"]]) +
      grid(["责任限额", ">金额"], [["死亡伤残赔偿限额", "180000 元"], ["医疗费用赔偿限额", "18000 元"], ["财产损失赔偿限额", "2000 元"]]) + ps("保险费合计（人民币大写）：陆佰陆拾伍元整　（¥：665.00 元）", "保险期间自 2026 年 09 月 15 日 0 时起至 2027 年 09 月 14 日 24 时止", "保险人　公司名称：安泰示范财产保险股份有限公司明海分公司", "公司地址：明海市示范区金融街 6 号　　服务电话：95500　签单日期：2026 年 09 月 10 日"),
    { insurer: ["安泰示范财产保险股份有限公司明海分公司", "安泰示范财产保险股份有限公司"], policyNumber: "PDZA202633010000004417", kind: ["auto", "liability"], insured: "李小雨", period: ["2026-09-15/2027-09-14"], premium: "665 CNY", renewalDate: "2027-09-14" }),
  paper("social-card", "insurance_card", { size: "card", font: "9pt", padding: "5mm 6mm" },
    `<p class="big c">中华人民共和国社会保障卡</p><div class="two" style="margin-top:4mm"><div style="width:20mm;height:25mm;background:#c9ced6"></div><div style="flex:1">${ps("姓名　李小雨", `社会保障号码　${ID2}`, "卡　号　K00417000", "发卡日期　2021年06月", "有效期限　10年")}</div></div>`,
    { insurer: ["中华人民共和国社会保障卡", "社会保障卡", "医保", "社会保障"], memberId: [ID2, "K00417000"], insured: "李小雨" }, { open: ["insurer", "validUntil"] }),

  // --- warranty, medicine --------------------------------------------------
  paper("warranty", "warranty", { size: "a5w", font: "10.5pt" },
    '<h1>保　修　卡</h1><p class="c">凭此卡及购机发票享受全国联保服务</p>' + grid(["", "", "", ""], [["产品名称", "全自动滚筒洗衣机", "产品型号", "XYJ-100G"], ["机身编号", "26A0004417", "购买日期", "2026年11月11日"], ["用户姓名", "李小雨", "联系电话", "13800000417"], ["销售单位", "明海电器城", "发票号码", "00451188"], ["安装地址", "明海市示范区老街 18 号 2 幢 301 室", "保修期限", "整机三年"]]) + ps("清波电器有限公司　服务热线：400-000-0000", "注：人为损坏、自行拆修不在保修范围内。"),
    { product: "全自动滚筒洗衣机", brand: ["清波电器有限公司", "清波电器", "清波"], model: "XYJ-100G", serialNumber: "26A0004417", purchaseDate: "2026-11-11", warrantyExpiry: ["2029-11-11", "2029-11-10"], purchasePlace: "明海电器城" }),
  paper("lab-report", "medical_record", { size: "a5w", font: "9pt", padding: "8mm 10mm" },
    '<h1>明海市第一示范医院检验报告单</h1>' + grid(["", "", "", ""], [["姓名：李小雨", "性别：女", "年龄：36岁", "标本号：0417"], ["科别：内科门诊", "病历号：M0041702", "标本种类：血清", "申请医生：王建华"], ["采样时间：2026-12-04 08:12", "接收时间：2026-12-04 08:40", "报告时间：2026-12-04 11:05", ""]], "") +
      grid(["序号", "项目名称", "结果", "单位", "参考范围"], [[1, "谷丙转氨酶(ALT)", "21", "U/L", "7-40"], [2, "谷草转氨酶(AST)", "19", "U/L", "13-35"], [3, "空腹血糖(GLU)", "5.2", "mmol/L", "3.9-6.1"], [4, "总胆固醇(TC)", "5.61 ↑", "mmol/L", "2.8-5.2"], [5, "甘油三酯(TG)", "1.18", "mmol/L", "0.56-1.7"]]) + "<p>检验者：刘芳　审核者：陈伟　　本报告仅对该标本负责</p>",
    { institution: "明海市第一示范医院", date: "2026-12-04", kind: "lab_result", physician: "王建华" }),
  paper("clinic-record", "medical_record", { size: "a5", font: "11pt" },
    '<h1>明海市第一示范医院<br>门诊病历</h1>' + ps("姓名：李小雨　性别：女　年龄：36岁", "就诊日期：2026年12月04日　科室：内科", "主诉：反复上腹部不适 2 周。", "现病史：患者 2 周前无明显诱因出现上腹部胀痛，餐后加重，无发热、呕吐。", "体格检查：腹软，上腹部轻压痛，无反跳痛。", "诊断：慢性胃炎", "处理：1. 奥美拉唑肠溶胶囊 20mg 每日一次 早餐前　2. 清淡饮食　3. 两周后复诊") + '<p class="r">医师签名：<span class="hwc">王建华</span></p>',
    { institution: "明海市第一示范医院", date: "2026-12-04", kind: ["visit_summary", "diagnosis"], physician: "王建华" }),
  paper("prescription", "medical_record", { size: "a5", font: "11pt" },
    '<h1>明海市老街社区卫生服务中心<br>处方笺</h1>' + two(ps("费别：医保", "科别：全科"), ps("处方编号：20261207-031", "开具日期：2026年12月07日")) + ps("姓名：张大川　性别：男　年龄：62岁", "临床诊断：高血压") + "<hr><p class='big'>Rp.</p>" + ps("1. 苯磺酸氨氯地平片　5mg × 28 片", "　　用法：每次 5mg　每日 1 次　口服", "2. 厄贝沙坦片　0.15g × 28 片", "　　用法：每次 0.15g　每日 1 次　口服") + "<hr>" + two(ps("医师：孙丽", "金额：46.20 元"), ps("审核药师：周敏", "调配：吴军")),
    { institution: "明海市老街社区卫生服务中心", date: "2026-12-07", kind: "prescription", physician: "孙丽" }),

  // --- certificates --------------------------------------------------------
  paper("diploma", "certificate", { size: [297, 210], serif: true, font: "17pt", padding: "24mm 30mm" },
    '<h1 style="font-size:32pt;letter-spacing:6mm">普通高等学校毕业证书</h1><p>学生 李小雨 性别 女，一九九〇年六月十八日生，于二〇〇八年九月至二〇一二年六月在本校工业设计专业四年制本科学习，修完教学计划规定的全部课程，成绩合格，准予毕业。</p><p>校　名：明海示范大学　　　校　长：赵国强</p><p>证书编号：100001201205004417</p><p class="r">二〇一二年六月二十五日</p>' + red("明海示范大学", 40, "38mm", "84mm"),
    { name: ["普通高等学校毕业证书", "毕业证书"], issuer: "明海示范大学", date: "2012-06-25", holder: "李小雨" }),
  paper("honor", "certificate", { size: [260, 185], serif: true, font: "18pt", padding: "24mm 26mm" },
    '<h1 style="font-size:36pt;color:#c02020;letter-spacing:8mm">荣誉证书</h1><p>周子涵 同学：</p><p>在 2025-2026 学年第二学期中表现突出，被评为"三好学生"。</p><p>特发此证，以资鼓励。</p><p class="r" style="margin-top:14mm">明海市老街小学<br>2026 年 7 月 3 日</p>' + red("明海市老街小学", 36, "40mm", "110mm"),
    { name: "荣誉证书", issuer: "明海市老街小学", date: "2026-07-03", holder: "周子涵" }),
  paper("employment-letter", "certificate", { font: "14pt", serif: true },
    `<h1>在职证明</h1><p>兹证明 李小雨（身份证号：${ID2}）自 2019 年 3 月 1 日起在我公司产品部工作，现任产品经理一职，月收入为人民币 11,900 元。</p><p>特此证明。</p><p class="r" style="margin-top:20mm">明海示范科技有限公司（盖章）<br>2026 年 12 月 1 日</p>` + red("明海示范科技有限公司", 40, "24mm", "64mm"),
    { name: "在职证明", issuer: "明海示范科技有限公司", date: "2026-12-01", holder: "李小雨" }),
  paper("card-sales", "business_card", { size: [90, 54], font: "8.5pt", padding: "6mm 7mm" },
    two('<p style="font-size:16pt"><b>赵强</b></p><p>区域销售经理</p>', '<p class="r b">清波电器有限公司</p><p class="r s">Qingbo Electric Co., Ltd.</p>') + '<div style="margin-top:7mm">' + ps("手机：138-0000-1234", "电话：0571-0000 5678 转 801", "邮箱：zhaoqiang@qingbo.example.cn", "地址：杭州市示范区工业大道 66 号", "网址：www.qingbo.example.cn") + "</div>",
    { name: "赵强", title: "区域销售经理", company: ["清波电器有限公司", "Qingbo Electric Co., Ltd."], phone: ["138-0000-1234", "13800001234"], email: "zhaoqiang@qingbo.example.cn", address: "杭州市示范区工业大道 66 号", website: "www.qingbo.example.cn" }),

  // --- identity ------------------------------------------------------------
  paper("passport", "passport", { size: [125, 88], font: "7.4pt", padding: "4mm 6mm", css: TIGHT },
    '<p class="b">中华人民共和国　PEOPLE\'S REPUBLIC OF CHINA</p><div class="two"><div style="width:32mm;height:42mm;background:#c9ced6;margin-top:2mm"></div><div style="flex:1">' + two(ps('<span class="s">类型/Type　P　国家码/Country Code　CHN</span>'), ps('<span class="s">护照号/Passport No.</span>', '<b style="font-size:11pt">E00004417</b>')) + '<p class="s">姓名/Name</p><p>李小雨<br>LI, XIAOYU</p>' +
      two(ps('<span class="s">性别/Sex</span>', "女/F"), ps('<span class="s">国籍/Nationality</span>', "中国/CHINESE")) + two(ps('<span class="s">出生日期/Date of birth</span>', "18 6月/JUN 1990"), ps('<span class="s">出生地点/Place of birth</span>', "浙江/ZHEJIANG")) + two(ps('<span class="s">签发日期/Date of issue</span>', "09 4月/APR 2021"), ps('<span class="s">有效期至/Date of expiry</span>', "08 4月/APR 2031")) + '<p class="s">签发机关/Authority　中华人民共和国国家移民管理局</p></div></div><div style="font-size:9.6pt;margin-top:2mm">' +
      mrz({ country: "CHN", surname: "LI", given: "XIAOYU", number: "E00004417", birth: "1990-06-18", sex: "F", expiry: "2031-04-08" }) + "</div>",
    { name: ["李小雨", "Li Xiaoyu", "LI, XIAOYU"], passportNumber: "E00004417", nationality: CHN, birthDate: "1990-06-18", sex: "F", issueDate: "2021-04-09", expiryDate: "2031-04-08", issuingCountry: CHN }),
  paper("id-front", "id_card", { size: "card", font: "9.5pt", padding: "6mm 6mm" },
    `<div class="two"><div style="flex:1">${ps("姓　名　李小雨", "性　别　女　　民　族　汉", "出　生　1990 年 6 月 18 日", "住　址　浙江省明海市示范区老街<br>　　　　18号2幢301室")}</div><div style="width:22mm;height:27mm;background:#c9ced6"></div></div><p style="margin-top:3mm">公民身份号码　<b style="font-size:11.5pt">${ID2}</b></p>`,
    { name: "李小雨", idNumber: ID2, birthDate: "1990-06-18", sex: "F", address: "浙江省明海市示范区老街18号2幢301室", country: CHN }),
  paper("id-back", "id_card", { size: "card", font: "10pt", padding: "8mm 8mm" },
    '<p class="c big">中华人民共和国</p><p class="c" style="font-size:18pt;font-weight:700;letter-spacing:2mm">居民身份证</p><div style="margin-top:9mm">' + ps("签发机关　明海市公安局示范分局", "有效期限　2016.05.20-2036.05.20") + "</div>",
    { expiryDate: "2036-05-20", issuer: "明海市公安局示范分局", country: CHN }),
  paper("licence", "drivers_license", { size: [88, 60], font: "8.5pt", padding: "4mm 5mm" },
    `<p class="c b">中华人民共和国机动车驾驶证</p><p class="c s">Driving License of the People's Republic of China</p><p>证号<span class="s">License No.</span>　<b>${ID2}</b></p><p>姓名<span class="s">Name</span>　李小雨　　性别<span class="s">Sex</span>　女　国籍<span class="s">Nationality</span>　中国</p><p>住址<span class="s">Address</span>　浙江省明海市示范区老街18号2幢301室</p><div class="two"><div>${ps('出生日期<span class="s">Date of Birth</span>　1990-06-18', '初次领证日期<span class="s">Date of First Issue</span>　2014-08-21', '准驾车型<span class="s">Class</span>　C1', '有效期限<span class="s">Valid Period</span>　2020-08-21 至 2030-08-21')}</div></div>`,
    { name: "李小雨", licenseNumber: ID2, birthDate: "1990-06-18", expiryDate: "2030-08-21", class: "C1" }, { open: ["region"] }),

  // --- customs and travellers ----------------------------------------------
  paper("customs-export", "form", { size: [297, 210], font: "8.5pt", padding: "9mm 10mm" },
    '<h1>中华人民共和国海关出口货物报关单</h1>' + two("<p>预录入编号：E20260000123456789</p>", "<p>海关编号：290520260123456789</p>") + grid(["", "", "", ""], [["境内发货人　杭州云帆示范贸易有限公司", "出境关别　示范海关", "出口日期　20261212", "申报日期　20261211"], ["境外收货人　SAMPLE IMPORT GMBH", "运输方式　水路运输", "运输工具名称及航次号　DEMO OCEAN/118W", "提运单号　DEMOBL00417"], ["生产销售单位　杭州云帆示范贸易有限公司", "监管方式　一般贸易", "征免性质　一般征税", "许可证号"], ["合同协议号　YF-2026-0417", "贸易国　德国", "运抵国　德国", "离境口岸　示范港"], ["件数　120", "毛重（千克）　1560", "净重（千克）　1380", "成交方式　FOB"]]) +
      grid(["项号", "商品编号", "商品名称及规格型号", "数量及单位", "单价/总价/币制", "最终目的国", "征免"], [[1, "9403609990", "木制书架|家用", "120 件", "38.50　4620.00　美元", "德国", "照章征税"]]) + "<p>报关人员　报关人员证号　申报单位（签章）　海关批注及签章</p>",
    { formName: "中华人民共和国海关出口货物报关单", issuer: ["示范海关", "中华人民共和国海关"], formNumber: ["290520260123456789", "E20260000123456789"], date: ["2026-12-12", "2026-12-11"], sender: "杭州云帆示范贸易有限公司", recipient: "SAMPLE IMPORT GMBH" }, { open: ["issuer", "fields"], mode: "customs" }),
  paper("health-declaration", "form", { size: "a5", font: "9.5pt", padding: "9mm 10mm" },
    '<h1>中华人民共和国出/入境健康申明卡</h1>' + ps("姓名：<span class='hwc'>李小雨</span>　　性别：□男 ☑女", "出生日期：<span class='hwc'>1990</span> 年 <span class='hwc'>6</span> 月 <span class='hwc'>18</span> 日　国籍/地区：<span class='hwc'>中国</span>", "护照号码：<span class='hwc'>E00004417</span>", "航班（船班/车次）号：<span class='hwc'>XX 5120</span>　座位号：<span class='hwc'>32A</span>", "此后 14 天内的联系地址和电话：<span class='hwc'>杭州市示范区老街 18 号　13800000417</span>", "1. 您过去 14 天内去过的国家和地区：<span class='hwc'>日本</span>", "2. 您有以下症状吗？□发热 □咳嗽 □呕吐 □腹泻　☑无", "我已阅知本申明卡所列事项，并保证以上申明内容真实准确。") + two("<p>旅客签名：<span class='hwc'>李小雨</span></p>", "<p>日期：<span class='hwc'>2026 年 12 月 16 日</span></p>"),
    { formName: ["中华人民共和国出/入境健康申明卡", "出/入境健康申明卡"], name: "李小雨", passportNumber: "E00004417", nationality: CHN, birthDate: "1990-06-18", flight: ["XX 5120", "XX5120"], date: "2026-12-16" }, { open: ["fields", "issuer"] }),
  paper("customs-traveller", "form", { size: [210, 120], font: "9pt", padding: "7mm 10mm" },
    '<h1>中华人民共和国海关<br>进境旅客行李物品申报单</h1>' + ps("请先阅读背面填单须知后填写") + grid(["", "", "", ""], [["1. 姓名", "DOE　JANE", "2. 性别", "□男 ☑女"], ["3. 出生日期", "1990 年 05 月 14 日", "4. 国籍（地区）", "美国"], ["5. 护照（进出境证件）号码", "X1234567", "6. 来自何地", "Tokyo"], ["7. 航班号", "XX 921", "8. 进境日期", "2026 年 12 月 17 日"]]) + ps("旅客携带有下列物品请在“□”划√", "□ 动、植物及其产品　□ 超过 20,000 元人民币现钞　□ 应申报的其他物品", "我已阅读本申报单背面所列事项，并保证所有申报属实。　旅客签名：<span class='hwe'>Jane Doe</span>"),
    { formName: ["中华人民共和国海关进境旅客行李物品申报单", "进境旅客行李物品申报单", "中华人民共和国海关 进境旅客行李物品申报单"], name: ["Jane Doe", "Doe Jane"], passportNumber: "X1234567", nationality: ["USA", "美国", "United States"], birthDate: "1990-05-14", flight: ["XX 921", "XX921"], date: "2026-12-17" }, { open: ["fields", "issuer"] }),
  paper("form-member", "form", { font: "11pt" },
    '<h1>明海市图书馆读者证申请表</h1><p class="r">填表日期：2026 年 12 月 9 日</p>' + grid(["", "", "", ""], [["姓名", "周敏", "性别", "女"], ["出生年月", "1985 年 2 月", "学历", "本科"], ["证件类型", "☑身份证　□护照　□其他", "证件号码", ID], ["联系电话", "139-0000-0001", "电子邮箱", "zhoumin@mail.example.cn"], ["通讯地址", "明海市示范区新桥路 7 号", "", ""], ["证件类别", "☑普通读者　□少儿读者", "押金", "100 元"]]) + ps("本人承诺遵守图书馆各项规章制度。", "申请人签名：<span class='hwc'>周敏</span>"),
    { formName: "明海市图书馆读者证申请表", date: "2026-12-09" }, { open: ["fields", "issuer", "name"] }),

  // --- notes, school, agreements -------------------------------------------
  paper("notes-meeting", "notes", { size: "a5", font: "14pt", padding: "13mm 12mm" },
    "<div class='hwc'><p class='big'>产品周会纪要</p><p>2026年12月14日　三楼会议室</p><p>1. 新版首页下周三上线，小周负责测试</p><p>2. 客服反馈登录慢，后端先查日志</p><p>3. 年会节目报名截止到周五</p><p>待办：给设计部发图标需求</p></div>",
    { title: "产品周会纪要", date: "2026-12-14" }, { mode: "handwritten_notes" }),
  paper("exam-chinese", "exam_paper", { font: "12pt" },
    '<h1>明海市老街小学 2026—2027 学年第一学期<br>三年级语文期中测试卷</h1><p>班级 <span class="hwc">三（2）班</span>　姓名 <span class="hwc">周子涵</span>　　分数：<span style="color:#d02020;font-family:Bradley Hand,cursive;font-size:22pt">93</span></p>' + ps("一、看拼音，写词语。（10 分）", "二、比一比，再组词。（8 分）", "三、给下列加点字选择正确的读音，打“√”。（6 分）", "四、按要求写句子。（12 分）", "五、根据课文内容填空。（14 分）", "六、阅读短文，回答问题。（20 分）", "七、习作：我的好朋友。（30 分）"),
    { subject: "chinese", score: 93 }, { open: ["questionCount", "date"], mode: "exam_paper" }),
  paper("contract-labour", "contract", { serif: true, font: "11pt" },
    `<h1>劳动合同书</h1><p>甲方（用人单位）：明海示范科技有限公司　　统一社会信用代码：${BUYER}</p><p>乙方（劳动者）：李小雨　　居民身份证号码：${ID2}</p><p>根据《中华人民共和国劳动合同法》，甲乙双方经平等自愿、协商一致签订本合同。</p>` + ps("第一条　本合同为固定期限劳动合同，期限自 2026 年 3 月 1 日起至 2029 年 2 月 28 日止。", "第二条　乙方同意从事产品经理岗位工作，工作地点为明海市。", "第三条　甲方每月 10 日前以货币形式支付乙方工资，月工资为人民币 11,900 元。", "第四条　甲乙双方按国家规定参加社会保险，缴纳住房公积金。", "第五条　乙方提前三十日以书面形式通知甲方，可以解除劳动合同。", "第六条　本合同一式两份，甲乙双方各执一份。") + two(ps("甲方（盖章）：明海示范科技有限公司", "2026 年 2 月 20 日"), ps("乙方（签字）：<span class='hwc'>李小雨</span>", "2026 年 2 月 20 日")),
    { parties: { all: ["明海示范科技有限公司", "李小雨"] }, title: ["劳动合同书", "劳动合同"], effectiveDate: "2026-03-01", expiryDate: "2029-02-28", noticePeriodDays: 30, amount: "11900 CNY" }, { open: ["noticeDeadline", "renewal", "amount"] }),
  paper("contract-purchase", "contract", { serif: true, font: "11.5pt" },
    '<h1>采购合同</h1><p class="r">合同编号：CG-2026-1188</p><p>买方：明海示范科技有限公司<br>卖方：示范办公用品有限公司</p><p>签订日期：2026 年 11 月 25 日</p>' + grid(["商品名称", "型号", ">数量", ">单价（元）", ">总价（元）"], [["人体工学椅", "ZY-01", 20, "860.00", "17,200.00"], ["升降桌", "SJ-140", 10, "1,580.00", "15,800.00"]]) + ps("合同总金额：人民币叁万叁仟元整（¥33,000.00）。", "交货时间：2026 年 12 月 20 日前送达买方指定地点。", "付款方式：合同签订后 3 个工作日内预付 30%，验收合格后支付余款。", "质保期：自验收之日起二年。") + two(ps("买方（盖章）：明海示范科技有限公司"), ps("卖方（盖章）：示范办公用品有限公司")),
    { parties: { all: ["明海示范科技有限公司", "示范办公用品有限公司"] }, title: "采购合同", effectiveDate: "2026-11-25", amount: "33000 CNY" }, { open: ["expiryDate"] }),
  paper("lease", "lease", { serif: true, font: "11.5pt" },
    `<h1>房屋租赁合同</h1><p>出租方（甲方）：张大川　身份证号：${ID}</p><p>承租方（乙方）：李小雨　身份证号：${ID2}</p>` + ps("一、甲方将坐落于明海市示范区新桥路 7 号 5 幢 602 室的房屋出租给乙方居住使用。", "二、租赁期限：2026 年 12 月 15 日至 2027 年 12 月 14 日，共 12 个月。", "三、月租金为人民币 3,500 元（大写：叁仟伍佰元整），按季度支付。", "四、乙方在签约时向甲方支付押金人民币 3,500 元，合同终止后无息退还。", "五、租赁期间水、电、燃气、物业费由乙方承担。", "六、任何一方提前解除合同，须提前 30 日书面通知对方，并支付一个月租金作为违约金。", "七、未经甲方同意，乙方不得转租、不得饲养宠物。") + two(ps("甲方签字：<span class='hwc'>张大川</span>"), ps("乙方签字：<span class='hwc'>李小雨</span>")) + '<p class="r">签订日期：2026 年 12 月 8 日</p>',
    { landlord: "张大川", address: ["明海市示范区新桥路 7 号 5 幢 602 室", "明海市示范区新桥路 7 号 5 幢 602 室的房屋"], startDate: "2026-12-15", endDate: "2027-12-14", monthlyRent: "3500 CNY", deposit: "3500 CNY", noticePeriodDays: 30 }, { open: ["petClause", "noticeDeadline"] }),
];
