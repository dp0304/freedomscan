/** Papers from Taiwan. */
import { grid, kv, mrz, paper as make, ps, seal, two, ubn, TIGHT, type Paper, type PaperLook, type PaperType, type Truth } from "./common.ts";

const paper = (id: string, type: PaperType, look: PaperLook, body: string, truth: Truth, more: Pick<Paper, "also" | "open" | "names" | "mode"> = {}): Paper => make(`tw-${id}`, type, "TW", look, body, truth, more);

const SHOP = ubn(12340);
const FIRM = ubn(45670);
const BUYER = ubn(77810);
const TWN = ["TWN", "中華民國", "Taiwan", "臺灣", "台灣"];

export const tw: Paper[] = [
  // --- shops ---------------------------------------------------------------
  paper("receipt-einvoice", "receipt", { size: [57, 122] },
    '<h1>晨光生活超市</h1><p class="c big">電子發票證明聯</p><p class="c big">115年11-12月</p><p class="c big">AB-12345678</p><p>2026-12-05 18:42:07</p>' +
      two("隨機碼 1234", "總計 287") + `<p>賣方 ${SHOP}</p><p style="text-align:center;letter-spacing:-.5px">▮▯▮▮▯▮▯▯▮▮▯▮▯▮▮▯▮▮▯▯▮▯▮▮▯▮</p><p class="s">機02 序00731 店長：林</p><p class="s">退貨憑電子發票證明聯正本辦理</p><hr>` +
      grid(["", ">", ">"], [["鮮奶 936ml", "1", "92 TX"], ["全麥吐司", "1", "55 TX"], ["雞蛋 10入", "1", "78 TX"], ["香蕉", "2", "62 TX"]], "") + "<p>合計 4 項　金額 287</p><p>悠遊卡 287</p>",
    { vendor: "晨光生活超市", date: "2026-12-05", total: "287 TWD", currency: "TWD", paymentMethod: "EasyCard" },
    { also: { invoice: { invoiceNumber: ["AB-12345678", "AB12345678"], issuer: "晨光生活超市", issueDate: "2026-12-05", amount: "287 TWD", currency: "TWD", status: "paid" } }, open: ["tax", "status"] }),
  paper("receipt-cafe", "receipt", { size: [80, 150] },
    '<h1>慢日子咖啡</h1><p class="c">台南市中西區示範路 88 號</p><p class="c">電話 06-000-1234</p><hr>' + two("桌號：A6", "人數：2") + "<p>開單時間：2026/12/12 14:08</p><p>單號：0047</p><hr>" +
      grid(["品名", ">數量", ">金額"], [["手沖單品（衣索比亞）", 1, 180], ["燕麥拿鐵", 1, 140], ["肉桂捲", 1, 70]], "") + "<hr>" +
      kv([["小計", "390"], ["服務費 10%", "39"], ["總計", '<b class="big">429</b>'], ["收現", "500"], ["找零", "71"]]) + '<p class="c">謝謝光臨　歡迎再來</p>',
    { vendor: "慢日子咖啡", date: "2026-12-12", total: "429 TWD", currency: "TWD", paymentMethod: "Cash" }),
  paper("receipt-handwritten", "receipt", { size: [150, 105], font: "11pt" },
    `<h1 style="letter-spacing:4mm">免用統一發票收據</h1>${two('<p>買受人：<span class="hw">示範國小家長會</span></p>', '<p>中華民國 <span class="hw">115</span> 年 <span class="hw">11</span> 月 <span class="hw">28</span> 日</p>')}` +
      grid(["品　名", "數量", "單價", "金　額", "備註"], [['<span class="hw">排骨便當</span>', '<span class="hw">30</span>', '<span class="hw">100</span>', '<span class="hw">3,000</span>', ""], ["&nbsp;", "", "", "", ""], ["&nbsp;", "", "", "", ""]]) +
      '<p style="margin-top:2mm">合計新臺幣　<span class="hw">零</span> 萬 <span class="hw">參</span> 仟 <span class="hw">零</span> 佰 <span class="hw">零</span> 拾 <span class="hw">零</span> 元整</p>' +
      two("<p>（蓋店章）</p>", `<p style="border:2px solid #c02020;color:#c02020;padding:1.5mm 3mm;text-align:center;font-weight:700">阿芳便當店<br><span class="s">負責人 陳阿芳　統編 ${ubn(21460)}<br>台中市西區示範街 12 號</span></p>`),
    { vendor: "阿芳便當店", date: "2026-11-28", total: "3000 TWD", currency: "TWD" }),
  paper("receipt-clinic", "receipt", { size: [148, 105], font: "10pt" },
    '<h1>安心耳鼻喉科診所　醫療費用收據</h1>' + grid(["", "", "", ""], [["姓名", "王小明", "病歷號碼", "004417"], ["就診日期", "115/12/03", "身分別", "健保"], ["科別", "耳鼻喉科", "醫師", "陳正安"]]) +
      grid([">掛號費", ">部分負擔", ">藥費", ">自費", ">應收金額"], [[100, 50, 0, 0, 150]]) + "<p>實收金額：150 元（現金）</p><p class='s'>本收據可作為申報所得稅列舉扣除之憑證，遺失恕不補發。</p>",
    { vendor: "安心耳鼻喉科診所", date: "2026-12-03", total: "150 TWD", currency: "TWD", paymentMethod: "Cash" },
    { also: { medical_record: { institution: "安心耳鼻喉科診所", date: "2026-12-03", physician: ["陳正安", "陳正安醫師"] } }, open: ["kind"] }),

  // --- invoices ------------------------------------------------------------
  paper("invoice-b2b", "invoice", { size: "a5w", font: "10pt" },
    `<h1>示範文具有限公司<br>電子發票證明聯</h1><p class="c">中華民國 115 年 11 月 26 日</p>${two(ps("發票號碼：CD-20260117", "買　　方：遠山設計股份有限公司", `統一編號：${BUYER}`, "地　　址：高雄市前鎮區示範二路 5 號 3 樓"), ps("格　　式：25", "隨 機 碼：8821"))}` +
      grid(["品名", ">數量", ">單價", ">金額", "備註"], [["影印紙 A4 70g", 10, 480, "4,800", ""], ["中性筆 0.5 黑", 24, 25, "600", ""], ["檔案夾", 40, 15, "600", ""]]) +
      grid(["", ">", "", ""], [["銷售額合計", "6,000", "營業人蓋統一發票專用章", ""], ["營業稅　應稅 ✓　零稅率　免稅", "300", `賣　　方：示範文具有限公司　統一編號：${FIRM}`, ""], ["總　計", "6,300", "", ""], ["總計新臺幣（中文大寫）　陸仟參佰元整", "", "", ""]]),
    { invoiceNumber: ["CD-20260117", "CD20260117"], issuer: "示範文具有限公司", recipient: "遠山設計股份有限公司", issueDate: "2026-11-26", amount: "6300 TWD", currency: "TWD" }, { open: ["status"] }),
  paper("invoice-request", "invoice", {},
    `<p class="big">遠山設計股份有限公司</p><p class="s">統一編號 ${BUYER}　高雄市前鎮區示範二路 5 號 3 樓　TEL 07-000-5678</p><h1>請　款　單</h1>${two(ps("客戶名稱：晴天文化有限公司", "聯絡人：陳美玲 小姐", `統一編號：${ubn(88230)}`), ps("請款單號：P1151201-03", "請款日期：2026 年 12 月 1 日", "付款期限：2026 年 12 月 31 日"))}` +
      grid(["項次", "項目說明", ">數量", ">單價", ">金額"], [[1, "活動主視覺設計", 1, "28,000", "28,000"], [2, "社群貼文版型", 6, "2,500", "15,000"], [3, "修改與完稿", 1, "5,000", "5,000"]]) +
      '<table style="width:70mm;margin-left:auto">' + [["小　計", "48,000"], ["營業稅 5%", "2,400"], ["應付總額", "<b>50,400</b>"]].map(([a, b]) => `<tr><td>${a}</td><td class="r">${b}</td></tr>`).join("") + "</table>" +
      ps("匯款資訊", "銀行：示範商業銀行（999）高雄分行", "戶名：遠山設計股份有限公司", "帳號：0000-888-123456"),
    { invoiceNumber: "P1151201-03", issuer: "遠山設計股份有限公司", recipient: "晴天文化有限公司", issueDate: "2026-12-01", dueDate: "2026-12-31", amount: "50400 TWD", currency: "TWD" }, { open: ["status"] }),

  // --- bills ---------------------------------------------------------------
  paper("bill-power", "bill", { font: "10pt" },
    '<h1>海島電力公司　繳費通知單</h1>' + two(ps("王小明　君　啟", "100 台北市中正區示範路 1 段 10 號 4 樓", "用電地址：同上"), ps("電號：07-31-4402-15-8", "用戶類別：表燈非營業", "輪流停電組別：C")) +
      grid(["計費期間", "抄表日", ">用電度數", ">繳費總金額", "繳費期限"], [["115/09/16 至 115/11/14", "115/11/14", "412", '<b class="big">1,286 元</b>', "<b>115/12/08</b>"]]) +
      "<h3>電費計算</h3>" + grid(["項目", ">金額（元）"], [["流動電費（非夏月）", "1,302.4"], ["節電獎勵", "-16.4"], ["應繳總金額", "1,286"]]) +
      grid(["", ">", ">", ">"], [["比較", "本期", "上期", "去年同期"], ["計費度數", 412, 655, 430], ["每日平均用電", "6.9", "10.6", "7.2"]]) + ps("服務專線 1900　網址 www.island-power.example", "逾期未繳將加收遲延繳付費用。"),
    { institution: "海島電力公司", accountNumber: ["07-31-4402-15-8", "07314402158"], period: "2026-09-16/2026-11-14", amountDue: "1286 TWD", dueDate: "2026-12-08" }),
  paper("bill-telecom", "bill", { font: "10pt" },
    '<p class="big">晨星電信股份有限公司</p><h1>115 年 11 月電信費帳單</h1>' + two(ps("陳美玲 小姐", "用戶號碼：0900-123-456", "帳單編號：9911-2026-1100-42"), kv([["本期應繳金額", '<b class="big">NT$799</b>'], ["繳費期限", "<b>2026/12/15</b>"], ["出帳日期", "2026/11/28"], ["計費期間", "2026/10/28 ~ 2026/11/27"]])) +
      grid(["費用項目", ">金額"], [["5G 輕量 799 月租費", "799"], ["通話費（網內免費）", "0"], ["簡訊費", "0"], ["本期小計", "799"]]) + grid(["前期帳款", ">"], [["上期應繳金額", "799"], ["已繳金額 2026/11/10", "-799"], ["前期未繳金額", "0"]]) + ps("未於期限前繳款者，本公司得暫停通信服務。"),
    { institution: "晨星電信股份有限公司", accountNumber: ["0900-123-456", "0900123456", "9911-2026-1100-42"], period: ["2026-10-28/2026-11-27", "2026-11"], amountDue: "799 TWD", dueDate: "2026-12-15" }),
  paper("bill-card", "bill", { font: "10pt" },
    '<h1>示範商業銀行　信用卡帳單</h1><p class="c">2026 年 12 月份</p>' + two(ps("王小明 先生", "台北市中正區示範路 1 段 10 號 4 樓", "卡號末四碼：4417"), kv([["結帳日", "2026/12/02"], ["繳款截止日", "<b>2026/12/17</b>"], ["本期應繳總額", '<b class="big">23,415</b>'], ["最低應繳金額", "1,171"], ["信用額度", "150,000"]])) +
      grid(["消費日", "入帳日", "消費明細", ">新臺幣金額"], [["11/04", "11/06", "上期應繳總額", "18,220"], ["11/15", "11/15", "自動扣繳　感謝您", "-18,220"], ["11/08", "11/10", "晨光生活超市　台北", "1,260"], ["11/12", "11/14", "高鐵　左營站", "1,490"], ["11/20", "11/22", "青田書店", "665"], ["11/23", "11/25", "蔚藍旅行社　分期 1/3", "20,000"]]) + ps("循環信用利率 9.75%。預借現金手續費請見背面。"),
    { institution: "示範商業銀行", accountNumber: ["4417"], period: ["2026-12", "2026-11"], amountDue: "23415 TWD", dueDate: "2026-12-17" }, { open: ["accountNumber", "period"] }),
  paper("bill-community", "bill", { size: "a5", font: "11pt" },
    '<h1>湖畔雅築社區管理委員會</h1><p class="c big">12 月份管理費繳費通知單</p>' + kv([["戶別", "B 棟 7 樓之 2"], ["住戶", "陳美玲"], ["管理費（28.5 坪 × 80 元）", "2,280 元"], ["汽車位清潔費", "500 元"], ["機車位清潔費", "200 元"], ["應繳合計", "<b>2,980 元</b>"], ["繳費期限", "12 月 20 日前"]], "line") + ps("請至警衛室繳納，或匯款至社區帳戶。", "管理委員會　敬啟　115 年 12 月 1 日"),
    { institution: ["湖畔雅築社區管理委員會", "湖畔雅築社區"], period: "2026-12", amountDue: "2980 TWD", dueDate: "2026-12-20" }, { open: ["accountNumber"] }),
  paper("bill-water", "bill", { size: [210, 99], font: "9.5pt", padding: "7mm 12mm" },
    '<p class="big">北城自來水事業處　水費帳單（繳費憑證）</p>' + two(ps("用戶名稱：王小明", "水號：1-02-345678-9", "用水地址：台北市中正區示範路 1 段 10 號 4 樓"), ps("用水計費期間：115年09月12日～115年11月11日", "本期用水度數：24 度", "下次抄表日期：116年01月11日")) +
      grid(["基本費", ">用水費", ">代徵污水費", ">水源保育費", ">應繳總金額", "繳費期限"], [["34", "134", "120", "9", "<b>297 元</b>", "<b>115年12月05日</b>"]]),
    { institution: "北城自來水事業處", accountNumber: ["1-02-345678-9", "1023456789"], period: "2026-09-12/2026-11-11", amountDue: "297 TWD", dueDate: "2026-12-05" }),

  // --- bank ----------------------------------------------------------------
  paper("statement-bank", "bank_statement", { font: "9.5pt" },
    '<h1>示範商業銀行　綜合對帳單</h1>' + two(ps("王小明 先生", "100 台北市中正區示範路 1 段 10 號 4 樓"), ps("對帳單期間：2026/11/01 – 2026/11/30", "製表日期：2026/12/01", "活期儲蓄存款帳號：012-34-56789-0")) +
      "<h3>帳戶往來明細　幣別：新臺幣</h3>" +
      grid(["日期", "摘要", ">支出", ">存入", ">餘額", "備註"], [["", "承前頁／期初餘額", "", "", "48,210", ""], ["11/05", "薪資轉帳", "", "48,903", "97,113", "十一月薪資"], ["11/08", "電費", "1,286", "", "95,827", "自動扣繳"], ["11/10", "水費", "297", "", "95,530", "自動扣繳"], ["11/12", "電話費", "799", "", "94,731", "自動扣繳"], ["11/15", "信用卡費", "18,220", "", "76,511", "繳費"], ["11/20", "跨行轉帳", "15,000", "", "61,511", "房租"], ["11/28", "ATM 提款", "3,000", "", "58,511", ""], ["11/30", "利息", "", "21", "58,532", ""], ["", "期末餘額", "", "", "58,532", ""]]) + ps("如有疑問，請於收到對帳單後十日內洽詢客服中心。"),
    { bank: "示範商業銀行", accountLast4: ["7890"], period: "2026-11-01/2026-11-30", openingBalance: "48210 TWD", closingBalance: "58532 TWD" }),
  paper("statement-passbook", "bank_statement", { size: [150, 190], font: "9pt", padding: "10mm 9mm" },
    two("<p>帳號 700-0012345-6789012</p>", "<p>戶名 陳美玲</p>") + grid(["日期", "摘要", ">支出金額", ">存入金額", ">結存金額", "備註"], [["1151001", "承前頁", "", "", "31,240", ""], ["1151005", "轉帳", "", "26,000", "57,240", "薪"], ["1151007", "水費", "", "", "", ""], ["1151007", "扣款", "342", "", "56,898", "水費"], ["1151012", "提款", "5,000", "", "51,898", "ATM"], ["1151018", "扣款", "1,108", "", "50,790", "電費"], ["1151031", "轉帳", "12,000", "", "38,790", "房租"]].filter((r) => r[4] !== "")),
    { accountLast4: ["9012"], openingBalance: "31240 TWD", closingBalance: "38790 TWD" }, { open: ["period", "bank"], names: ["2026-10 對帳單"] }),

  // --- work and tax --------------------------------------------------------
  paper("paystub", "pay_stub", { size: "a5w", font: "10pt" },
    '<h1>遠山設計股份有限公司　薪資單</h1><p class="c">民國 115 年 11 月份</p>' + grid(["", "", "", ""], [["員工姓名", "王小明", "部門", "設計部"], ["員工編號", "A0117", "發薪日", "115/12/05"]]) +
      grid(["應發項目", ">金額", "應扣項目", ">金額"], [["本薪", "45,000", "勞保費", "1,100"], ["伙食津貼", "2,400", "健保費", "710"], ["職務加給", "5,000", "代扣所得稅", "1,687"], ["應發合計", "52,400", "應扣合計", "3,497"]]) + '<p class="r big">實發金額：48,903 元</p>',
    { employer: "遠山設計股份有限公司", period: "2026-11", payDate: "2026-12-05", grossPay: "52400 TWD", netPay: "48903 TWD" }),
  paper("tax-withholding", "tax_form", { size: "a5w", font: "9.5pt" },
    `<h1>各類所得扣繳暨免扣繳憑單</h1><p class="c">所得年度 114 年度</p>` + grid(["", "", "", ""], [["扣繳單位統一編號", BUYER, "扣繳單位名稱", "遠山設計股份有限公司"], ["扣繳單位地址", "高雄市前鎮區示範二路 5 號 3 樓", "扣繳義務人", "李大同"], ["所得人統一編（證）號", "A123456789", "所得人姓名", "王小明"], ["格式代號及所得類別", "50 薪資", "所得給付年月", "自 114 年 1 月至 114 年 12 月"]]) +
      grid([">給付總額", ">扣繳率", ">扣繳稅額", ">給付淨額"], [["624,000", "5%", "20,244", "603,756"]]),
    { formType: ["扣繳憑單", "各類所得扣繳暨免扣繳憑單"], taxYear: 2025, payer: "遠山設計股份有限公司", amount: "624000 TWD", taxpayerId: "A123456789" }),
  paper("tax-house", "tax_form", { font: "10pt" },
    '<h1>示範市政府稅捐稽徵處<br>115 年房屋稅繳款書</h1>' + two(ps("納稅義務人：陳美玲", "稅籍編號：0118-2244-000", "房屋坐落：示範市中正區示範路 1 段 10 號 4 樓"), ps("課稅期間：114 年 7 月 1 日至 115 年 6 月 30 日", "繳納期間：115 年 5 月 1 日至 115 年 5 月 31 日止")) +
      grid(["課稅現值", ">稅率", ">應納稅額"], [["318,500 元", "1.2%", "3,822 元"]]) + ps("應納稅額：新臺幣參仟捌佰貳拾貳元整", "逾期繳納者，每逾 3 日按滯納數額加徵 1% 滯納金。"),
    { formType: ["房屋稅繳款書", "115年房屋稅繳款書", "房屋稅"], taxYear: 2026, amount: "3822 TWD" },
    { also: { bill: { institution: ["示範市政府稅捐稽徵處"], period: "2025-07-01/2026-06-30", amountDue: "3822 TWD", dueDate: "2026-05-31" } }, open: ["payer", "accountNumber", "taxpayerId", "period"] }),

  // --- insurance -----------------------------------------------------------
  paper("policy-auto", "insurance_policy", { font: "10pt" },
    '<h1>青松產物保險股份有限公司<br>汽車保險單</h1>' + grid(["", "", "", ""], [["保單號碼", "1826-05AMC0012345", "簽單日期", "115 年 7 月 22 日"], ["要保人", "王小明", "被保險人", "王小明"], ["牌照號碼", "ABC-0123", "廠牌車型", "示範牌 1.8 轎車"], ["保險期間", "自 115 年 8 月 1 日中午 12 時起至 116 年 8 月 1 日中午 12 時止", "繳別", "年繳"]]) +
      grid(["承保險種", "保險金額（新臺幣）", "自負額", ">保險費"], [["強制汽車責任保險", "每一人死亡 200 萬元", "無", "1,346"], ["第三人責任險（體傷）", "每一人 300 萬元", "無", "2,214"], ["第三人責任險（財損）", "每一事故 50 萬元", "無", "1,302"]]) + '<p class="r"><b>總保險費：NT$ 4,862</b></p>' + ps("申訴專線 0800-000-000"),
    { insurer: "青松產物保險股份有限公司", policyNumber: "1826-05AMC0012345", kind: "auto", insured: "王小明", period: "2026-08-01/2027-08-01", premium: "4862 TWD", renewalDate: "2027-08-01" }),
  paper("health-card", "insurance_card", { size: "card", font: "8.5pt", padding: "6mm 6mm" },
    '<p class="big" style="color:#0a6e4e">全民健康保險</p><p class="s">NATIONAL HEALTH INSURANCE</p><div style="margin-top:6mm;font-size:11pt"><p>王小明</p><p>A123456789</p><p>70/03/12</p><p>0000 1234 5678</p></div>',
    { insurer: "全民健康保險", memberId: ["0000 1234 5678", "000012345678", "A123456789"], insured: "王小明" }, { open: ["memberId"] }),

  // --- warranty, medicine, school -----------------------------------------
  paper("warranty", "warranty", { size: "a5", font: "10.5pt" },
    '<p class="big c">晴風家電</p><h1>產品保固卡</h1>' + grid(["", ""], [["產品名稱", "變頻空氣清淨機"], ["型　　號", "QF-AP320"], ["機　　號", "QF26K004417"], ["購買日期", "115 年 11 月 11 日"], ["保固期限", "自購買日起一年"], ["經 銷 商", "大安電器行"], ["顧客姓名", "陳美玲"]]) + ps("保固期間內，產品在正常使用下故障，憑本卡免費維修。", "濾網為耗材，不在保固範圍。", "客服專線 0800-111-000"),
    { product: "變頻空氣清淨機", brand: ["晴風家電", "晴風"], model: "QF-AP320", serialNumber: "QF26K004417", purchaseDate: "2026-11-11", warrantyExpiry: ["2027-11-11", "2027-11-10"], purchasePlace: "大安電器行" }),
  paper("diagnosis", "medical_record", { size: "a5w", font: "10.5pt" },
    '<h1>仁和綜合醫院　診斷證明書</h1>' + grid(["", "", "", ""], [["姓名", "王小明", "性別", "男"], ["出生日期", "民國 70 年 3 月 12 日", "病歷號碼", "00918273"], ["科別", "骨科", "應診日期", "115 年 12 月 2 日"]]) + "<p style='margin-top:3mm'>病名：右側腳踝扭傷</p><p>醫師囑言：病人於 115 年 12 月 2 日至本院門診治療，宜休養七日，避免劇烈運動，一週後回診追蹤。</p>" + two(ps("以上病人經本院醫師診斷屬實，特予證明。"), ps("主治醫師：林志文", "證明書開立日期：115 年 12 月 2 日")),
    { institution: "仁和綜合醫院", date: "2026-12-02", kind: "diagnosis", physician: "林志文" }),
  paper("medicine-bag", "medical_record", { size: [130, 180], font: "10pt" },
    '<h1>仁和綜合醫院　藥袋</h1>' + kv([["姓名", "陳美玲　女　38 歲"], ["病歷號", "00552201"], ["就診日期", "2026/12/08"], ["科別", "家庭醫學科"], ["醫師", "張雅雯"], ["領藥號", "0326"]]) + "<hr><p class='big'>普拿疼錠 500mg</p>" + kv([["用法", "一天 3 次，三餐飯後服用"], ["用量", "每次 1 粒"], ["天數", "3 天"], ["總量", "9 粒"], ["適應症", "解熱、鎮痛"], ["副作用", "少數人可能有皮疹"]]) + ps("藥師：吳文傑", "諮詢電話 02-0000-1234"),
    { institution: "仁和綜合醫院", date: "2026-12-08", kind: "prescription", physician: "張雅雯" }, { open: ["kind"] }),
  paper("diploma", "certificate", { size: [297, 210], serif: true, font: "17pt", padding: "24mm 30mm" },
    '<h1 style="font-size:32pt;letter-spacing:6mm">畢業證書</h1><p>學生 王小明　中華民國 90 年 5 月 6 日生</p><p>在本校設計學院視覺傳達學系修業期滿成績及格准予畢業</p><p>依學位授予法之規定授予　設計學士學位</p><p>此證</p><p style="margin-top:14mm;font-size:22pt">示範科技大學　校長　李大同</p><p>中華民國 112 年 6 月 10 日</p>',
    { name: "畢業證書", issuer: "示範科技大學", date: "2023-06-10", holder: "王小明" }),
  paper("award", "certificate", { size: "a4", serif: true, font: "20pt", padding: "34mm 26mm" },
    '<h1 style="font-size:40pt;letter-spacing:16mm">獎　狀</h1><p style="font-size:14pt">示範獎字第 1150417 號</p><p>四年二班　陳小安　同學</p><p>參加本校一一五學年度校內書法比賽中年級組，榮獲</p><p class="c" style="font-size:30pt">第二名</p><p>表現優異，特頒此狀，以資鼓勵。</p><p style="margin-top:12mm">示範國民小學　校長　黃淑芬</p><p>中華民國 115 年 12 月 11 日</p>',
    { name: "獎狀", issuer: "示範國民小學", date: "2026-12-11", holder: "陳小安" }),
  paper("card-designer", "business_card", { size: [90, 54], font: "8.5pt", padding: "7mm 8mm" },
    '<p style="font-size:9pt">遠山設計股份有限公司</p><p style="font-size:17pt;margin:3mm 0 0">陳 美 玲</p><p>資深視覺設計師</p><div style="margin-top:4mm"><p>手機 0900-123-456　電話 07-000-5678</p><p>meiling.chen@yuanshan.example.tw</p><p>806 高雄市前鎮區示範二路 5 號 3 樓</p></div>',
    { name: ["陳美玲", "陳 美 玲"], title: "資深視覺設計師", company: "遠山設計股份有限公司", phone: ["0900-123-456", "0900123456", "07-000-5678"], email: "meiling.chen@yuanshan.example.tw", address: "806 高雄市前鎮區示範二路 5 號 3 樓" }),

  // --- identity ------------------------------------------------------------
  paper("passport", "passport", { size: [125, 88], font: "7.4pt", padding: "4mm 6mm", css: TIGHT },
    '<p class="b">中華民國 REPUBLIC OF CHINA　　護照 PASSPORT</p><div class="two"><div style="width:32mm;height:42mm;background:#c9ced6;margin-top:2mm"></div><div style="flex:1"><p class="s">型式/Type　P　　代碼/Code　TWN　　護照號碼/Passport No.</p><p class="r b" style="font-size:11pt">312345674</p><p class="s">姓名/Name (Surname, Given names)</p><p>王小明<br>WANG, HSIAO-MING</p>' +
      two(ps('<span class="s">國籍/Nationality</span>', "REPUBLIC OF CHINA"), ps('<span class="s">身分證統一編號/Personal Id. No.</span>', "A123456789")) + two(ps('<span class="s">性別/Sex</span>', "M"), ps('<span class="s">出生日期/Date of birth</span>', "12 MAR 1981")) + two(ps('<span class="s">發照日期/Date of issue</span>', "05 SEP 2022"), ps('<span class="s">效期截止日期/Date of expiry</span>', "05 SEP 2032")) + '<p class="s">發照機關/Authority　外交部 MINISTRY OF FOREIGN AFFAIRS</p></div></div><div style="font-size:9.6pt;margin-top:2mm">' +
      mrz({ country: "TWN", surname: "WANG", given: "HSIAO-MING", number: "312345674", birth: "1981-03-12", sex: "M", expiry: "2032-09-05", personal: "A123456789" }) + "</div>",
    { name: ["王小明", "Wang Hsiao-Ming", "WANG, HSIAO-MING"], passportNumber: "312345674", nationality: TWN, birthDate: "1981-03-12", sex: "M", issueDate: "2022-09-05", expiryDate: "2032-09-05", issuingCountry: TWN }),
  paper("id-front", "id_card", { size: "card", font: "9pt", padding: "4mm 5mm" },
    '<p class="b">中華民國國民身分證</p><div class="two"><div style="flex:1"><p style="margin-top:3mm">姓名　<span class="big">陳美玲</span></p><p>出生<br>年月日　民國 77 年 8 月 9 日</p><p class="s">發證日期　民國 110 年 4 月 15 日（北市）換發</p></div><div style="width:22mm;height:28mm;background:#c9ced6"></div></div>' + two("<p>性別 女</p>", "<p>統一編號　<b>F200000008</b></p>"),
    { name: "陳美玲", idNumber: "F200000008", birthDate: "1988-08-09", sex: "F", issuer: ["北市"], country: TWN }),
  paper("licence", "drivers_license", { size: "card", font: "7.6pt", padding: "3mm 5mm", css: TIGHT },
    '<p class="b">中華民國　普通小型車駕駛執照</p><p class="s">R.O.C. DRIVER LICENSE</p><div class="two"><div style="flex:1">' + kv([["駕照號碼", "A123456789"], ["姓　　名", "王小明"], ["性　　別", "男"], ["出生日期", "070年03月12日"], ["住　　址", "台北市中正區示範路1段10號4樓"], ["駕照種類", "普通小型車"], ["發照日期", "110年05月20日"], ["有效日期", "116年05月20日"], ["審　　驗", "管轄編號 0123"]]) + '</div><div style="width:20mm;height:26mm;background:#c9ced6"></div></div>',
    { name: "王小明", licenseNumber: "A123456789", birthDate: "1981-03-12", expiryDate: "2027-05-20", class: "普通小型車" }, { open: ["region"] }),

  // --- travellers ----------------------------------------------------------
  paper("arrival-card", "form", { size: [150, 105], font: "9pt", padding: "6mm 7mm" },
    '<h1>入國登記表　ARRIVAL CARD</h1>' + grid(["", "", ""], [["姓 Family Name<br><span class='hwe big'>DOE</span>", "名 Given Name<br><span class='hwe big'>JANE</span>", "護照號碼 Passport No.<br><span class='hwe big'>X1234567</span>"], ["出生日期 Date of Birth<br><span class='hwe'>1990 / 05 / 14</span>", "國籍 Nationality<br><span class='hwe'>USA</span>", "性別 Sex　□男 Male　☑女 Female"], ["航班．船名 Flight / Vessel No.<br><span class='hwe big'>XX 802</span>", "職業 Occupation<br><span class='hwe'>Engineer</span>", "簽證種類 Visa Type　☑免簽證 Visa-Exempt"], ["居留證 / 簽證號碼 Visa No.", "來臺住址或飯店名稱 Address or Hotel Name in Taiwan<br><span class='hwe'>Demo Hotel, Taipei</span>", "預定出國日期 Intended Departure Date<br><span class='hwe'>2026 / 12 / 28</span>"], ["旅行目的 Purpose of Visit　☑觀光 Sightseeing　□商務 Business", "旅客簽名 Signature<br><span class='hwe'>Jane Doe</span>", "入國日期 Arrival Date<br><span class='hwe'>2026 / 12 / 19</span>"]]),
    { formName: ["入國登記表 ARRIVAL CARD", "入國登記表"], name: ["Jane Doe", "Doe Jane"], passportNumber: "X1234567", nationality: ["USA", "United States"], birthDate: "1990-05-14", flight: ["XX 802", "XX802"], date: "2026-12-19" }),
  paper("customs-traveller", "form", { size: [210, 148], font: "9.5pt", padding: "8mm 10mm" },
    '<h1>中華民國海關申報單<br><span style="font-size:12pt">CUSTOMS DECLARATION</span></h1>' + grid(["", "", "", ""], [["入境班次 Flight No.", "XX 107", "出發地 From", "東京 Tokyo"], ["入境日期 Date", "115 年 12 月 18 日", "出生日期 Date of Birth", "77 年 8 月 9 日"], ["姓名 Name", "陳美玲", "性別 Sex", "女 F"], ["護照號碼 Passport No.", "300112233", "國籍 Nationality", "中華民國"], ["職業 Occupation", "設計師", "隨行家屬人數", "1"], ["來台地址 Address in Taiwan", "高雄市前鎮區示範二路 5 號 3 樓", "", ""]]) +
      ps("申報事項（請勾選）", "1. 菸逾 200 支、酒逾 1 公升　□是 ☑否", "2. 外幣現鈔總值逾 1 萬美元　□是 ☑否", "3. 動植物及其產品　□是 ☑否", "本人已詳閱背面說明，並據實申報。　旅客簽名：<span class='hw'>陳美玲</span>"),
    { formName: ["中華民國海關申報單", "中華民國海關申報單 CUSTOMS DECLARATION"], name: "陳美玲", passportNumber: "300112233", nationality: TWN, birthDate: "1988-08-09", flight: ["XX 107", "XX107"], date: "2026-12-18" }, { open: ["fields"] }),
  paper("customs-import", "form", { font: "8.5pt", padding: "9mm 9mm" },
    '<h1>進口報單</h1>' + grid(["", "", "", ""], [["報單號碼", "AA/15/123/04567", "進口日期", "115 年 12 月 07 日"], ["納稅義務人（中、英文）名稱", "晴天文化有限公司 SUNNY CULTURE CO., LTD.", "報關日期", "115 年 12 月 09 日"], ["統一編號", ubn(88230), "提單號數", "DEMO12345678"], ["賣方國家、名稱", "JP　SAMPLE TRADING CO., LTD.", "船（機）名及呼號（班次）", "DEMO STAR 052E"], ["貿易條件", "FOB", "起岸價格 CIF", "TWD 128,440"]]) +
      grid(["項次", "貨物名稱、牌名、規格", "稅則號別", ">淨重（公斤）", ">數量（單位）", ">完稅價格"], [[1, "PRINTED BOOKS", "4901.99.00", "320.0", "800 PCE", "96,320"], [2, "PAPER BAGS", "4819.40.00", "85.5", "2,000 PCE", "32,120"]]) + ps("進口稅 1,606　推廣貿易服務費 51　營業稅 6,505　稅費合計 8,162"),
    { formName: "進口報單", issuer: ["海關"], formNumber: ["AA/15/123/04567", "AA1512304567"], date: ["2026-12-07", "2026-12-09"], sender: "SAMPLE TRADING CO., LTD.", recipient: ["晴天文化有限公司", "晴天文化有限公司 SUNNY CULTURE CO., LTD.", "SUNNY CULTURE CO., LTD."] }, { open: ["issuer", "fields"], mode: "customs" }),
  paper("form-leave", "form", { size: "a5w", font: "11pt" },
    '<h1>員工請假單</h1>' + grid(["", "", "", ""], [["姓名", "<span class='hw'>王小明</span>", "部門", "<span class='hw'>設計部</span>"], ["假別", "□事假　☑病假　□特休　□公假", "職務代理人", "<span class='hw'>陳美玲</span>"], ["請假時間", "自 115 年 12 月 2 日 9 時起至 115 年 12 月 4 日 18 時止　共 3 日", "申請日期", "115 年 12 月 2 日"], ["事由", "<span class='hw'>腳踝扭傷，在家休養</span>", "", ""]]) + grid(["申請人", "部門主管", "人事", "總經理"], [["&nbsp;<br>&nbsp;", "", "", ""]]),
    { formName: "員工請假單", date: "2026-12-02" }, { open: ["fields", "issuer", "name"] }),

  // --- notes and school ----------------------------------------------------
  paper("notes", "notes", { size: "a5", font: "15pt", padding: "14mm 12mm" },
    "<div class='hw'><p class='big'>生物筆記　光合作用</p><p>2026.12.15</p><p>1. 場所：葉綠體</p><p>2. 光反應：在類囊體膜上，把光能變成 ATP</p><p>3. 碳反應：在基質中固定二氧化碳</p><p>★ 重點：水分解產生氧氣</p><p>→ 下週一小考！</p></div>",
    { title: ["生物筆記　光合作用", "生物筆記 光合作用"], date: "2026-12-15", subject: "biology" }, { mode: "handwritten_notes" }),
  paper("exam-math", "exam_paper", { font: "12pt" },
    '<h1>示範國民中學 115 學年度第一學期<br>第二次段考　八年級數學科試卷</h1><p>八年 <span class="hw">3</span> 班　座號 <span class="hw">17</span>　姓名 <span class="hw">陳小安</span>　　得分 <span style="color:#d02020;font-family:Bradley Hand,cursive;font-size:22pt">86</span></p><p>考試日期：115 年 12 月 1 日</p>' +
      ps("一、選擇題（每題 5 分）", "(<span class='hw'>B</span>) 1. 若 2x + 5 = 17，則 x = ？　(A) 5　(B) 6　(C) 7　(D) 8", "(<span class='hw'>A</span>) 2. 下列何者為質數？　(A) 97　(B) 91　(C) 87　(D) 51", "(<span class='hw'>C</span>) 3. 直角三角形兩股長 6 與 8，斜邊長為？　(A) 9　(B) 12　(C) 10　(D) 14", "二、填充題（每格 5 分）", "4. 因式分解 x² − 9 = <span class='hw'>(x+3)(x−3)</span>", "5. 一個等差數列首項為 3、公差為 4，第 10 項為 <span class='hw'>39</span>"),
    { subject: "math", date: "2026-12-01", score: 86, questionCount: 5 }, { mode: "exam_paper" }),

  // --- agreements ----------------------------------------------------------
  paper("contract-service", "contract", { serif: true, font: "12pt" },
    '<h1>設計服務合約書</h1><p>立合約書人　晴天文化有限公司（以下簡稱甲方）<br>　　　　　　遠山設計股份有限公司（以下簡稱乙方）</p><p>茲因甲方委託乙方辦理品牌設計，雙方同意訂立本合約，條款如下：</p>' +
      ps("第一條　合約期間：自中華民國 116 年 1 月 1 日起至 116 年 12 月 31 日止。", "第二條　服務報酬：總價新臺幣參拾陸萬元整（NT$360,000，含稅），按月平均給付。", "第三條　乙方應於每月五日前交付當月設計稿件，甲方應於七日內確認。", "第四條　期滿前三十日，任一方未以書面表示不續約者，本合約自動延長一年。", "第五條　任一方欲提前終止本合約，應於三十日前以書面通知他方。", "第六條　因本合約涉訟時，雙方同意以臺灣高雄地方法院為第一審管轄法院。") + two(ps("甲　方：晴天文化有限公司", "代表人：吳晴天"), ps("乙　方：遠山設計股份有限公司", "代表人：李大同")) + '<p class="c">中　華　民　國　115　年　12　月　15　日</p>',
    { parties: { all: ["晴天文化有限公司", "遠山設計股份有限公司"] }, title: "設計服務合約書", effectiveDate: "2027-01-01", expiryDate: "2027-12-31", noticePeriodDays: 30, amount: "360000 TWD" }, { open: ["renewal", "noticeDeadline"] }),
  paper("lease", "lease", { serif: true, font: "11.5pt" },
    '<h1>房屋租賃契約書</h1><p>立契約書人：出租人 張大川（以下簡稱甲方）、承租人 王小明（以下簡稱乙方），因房屋租賃事件，訂立本契約，雙方同意之條件如下：</p>' +
      ps("第一條　租賃標的：台北市中正區示範路 1 段 10 號 4 樓。", "第二條　租賃期間：自民國 116 年 2 月 1 日起至民國 118 年 1 月 31 日止，計二年。", "第三條　租金：每月新臺幣 18,500 元整，乙方應於每月五日前支付。", "第四條　押金：新臺幣 37,000 元整，於租期屆滿返還房屋時無息退還。", "第五條　使用限制：本房屋供住宅使用，乙方不得飼養寵物，亦不得轉租。", "第六條　任一方提前終止租約，應於一個月前通知他方。", "第七條　水、電、瓦斯及網路費由乙方負擔，管理費由甲方負擔。") + two(ps("出租人（甲方）：張大川", "身分證統一編號：B100000002", "電話：0900-000-111"), ps("承租人（乙方）：王小明", "身分證統一編號：A123456789", "電話：0900-123-456")) + '<p class="c">中華民國 115 年 12 月 18 日</p>',
    { landlord: "張大川", address: "台北市中正區示範路 1 段 10 號 4 樓", startDate: "2027-02-01", endDate: "2029-01-31", monthlyRent: "18500 TWD", deposit: "37000 TWD", noticePeriodDays: [30, 31] }, { open: ["petClause", "noticeDeadline"] }),
  paper("letter-school", "other", { font: "12pt" },
    `<h1>示範國民小學　家長通知書</h1><p>親愛的家長您好：</p><p>本校訂於 115 年 12 月 24 日（星期四）上午九時舉行歲末音樂會，地點為本校活動中心，誠摯邀請您蒞臨觀賞。當日請由側門進入，校內不開放停車。</p><p>敬祝　闔家平安</p><p class="r">示範國民小學　教務處　敬上<br>115 年 12 月 14 日</p>${seal("示範國民小學", 28)}`,
    { title: ["示範國民小學 家長通知書", "家長通知書"], date: "2026-12-14", sender: ["示範國民小學", "示範國民小學 教務處"] }, { also: { notes: {}, form: {} }, open: ["title", "sender", "date"] }),
];
