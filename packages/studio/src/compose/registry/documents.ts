/** Everyday paperwork: names, form slots and sample values. The drawings are in `../document/`. */
import type { DocumentId, Lang, LocalText, Slot, TemplateInfo } from "../types.ts";
import { L, pick, S, slot } from "./slots.ts";

const doc = (id: DocumentId, name: LocalText, slots: readonly Slot[], sample: (lang: Lang) => Record<string, unknown>): TemplateInfo => ({
  id,
  group: "document",
  name,
  aspect: 210 / 297,
  slots,
  sample,
});

const idNumber = (key: string, label: LocalText): Slot => slot(key, "text", label, { max: 20 });

const CURRENCY = slot("currency", "choice", L("幣別", "币种", "Currency"), {
  choices: [
    { value: "TWD", label: L("新臺幣", "新台币", "New Taiwan dollar") },
    { value: "CNY", label: L("人民幣", "人民币", "Chinese yuan") },
    { value: "HKD", label: L("港幣", "港币", "Hong Kong dollar") },
    { value: "USD", label: L("美元", "美元", "US dollar") },
    { value: "EUR", label: L("歐元", "欧元", "Euro") },
    { value: "GBP", label: L("英鎊", "英镑", "Pound sterling") },
    { value: "JPY", label: L("日圓", "日元", "Japanese yen") },
    { value: "SGD", label: L("新加坡元", "新加坡元", "Singapore dollar") },
  ],
});

export const LEAVE_KINDS = [
  { value: "personal", label: L("事假", "事假", "Personal leave") },
  { value: "sick", label: L("病假", "病假", "Sick leave") },
  { value: "annual", label: L("特別休假", "年假", "Annual leave") },
  { value: "marriage", label: L("婚假", "婚假", "Marriage leave") },
  { value: "maternity", label: L("產假", "产假", "Maternity leave") },
  { value: "paternity", label: L("陪產假", "陪产假", "Paternity leave") },
  { value: "bereavement", label: L("喪假", "丧假", "Bereavement leave") },
  { value: "comp", label: L("補休", "调休", "Time off in lieu") },
  { value: "other", label: L("其他", "其他", "Other") },
] as const;

export const DOCUMENT_TEMPLATES: readonly TemplateInfo[] = [
  doc(
    "doc-leave-request",
    L("請假單", "请假条", "Leave request"),
    [
      slot("applicant", "text", L("申請人", "申请人", "Name"), { required: true, max: 12 }),
      slot("department", "text", L("部門", "部门", "Department"), { max: 14 }),
      slot("position", "text", L("職稱", "职位", "Position"), { max: 14 }),
      slot("to", "text", L("主管", "主管", "Approver"), { max: 12 }),
      slot("kind", "choice", L("假別", "请假类型", "Type of leave"), { choices: LEAVE_KINDS }),
      slot("reason", "lines", L("事由", "事由", "Reason"), { max: 80 }),
      slot("start", "date", L("開始日期", "开始日期", "First day"), { required: true }),
      slot("end", "date", L("結束日期", "结束日期", "Last day"), { required: true }),
      slot("days", "number", L("天數", "天数", "Days")),
      slot("handover", "lines", L("職務代理", "工作交接", "Cover while away"), { max: 80 }),
      slot("contact", "text", L("緊急聯絡", "紧急联系", "Contact"), { max: 30 }),
      S.date,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { applicant: "林予安", department: "設計部", position: "資深設計師", to: "周主任", kind: "personal", reason: "家中長輩手術，需陪同就醫並照料，特此請假，懇請准予。", start: "2027-03-08", end: "2027-03-10", days: 3, handover: "首頁改版由陳可代為處理，檔案已整理至共用資料夾。", contact: "0912-000-148", date: "2027-03-02" },
        { applicant: "林予安", department: "设计部", position: "资深设计师", to: "周主管", kind: "personal", reason: "家中长辈手术，需陪同就医并照料，特此请假，恳请批准。", start: "2027-03-08", end: "2027-03-10", days: 3, handover: "首页改版由陈可代为处理，文件已整理至共享文件夹。", contact: "138-0000-0148", date: "2027-03-02" },
        { applicant: "Ian Lin", department: "Design", position: "Senior designer", to: "Ms. Zhou", kind: "personal", reason: "A close relative is having surgery and I need to be with them at the hospital and at home afterwards.", start: "2027-03-08", end: "2027-03-10", days: 3, handover: "Kay Chen will look after the homepage redesign. All files are in the shared folder.", contact: "+1 555 010 0148", date: "2027-03-02" },
      ),
  ),
  doc(
    "doc-handover",
    L("工作交接單", "工作交接单", "Handover note"),
    [
      slot("from", "text", L("移交人", "移交人", "Handed over by"), { required: true, max: 12 }),
      slot("to", "text", L("接收人", "接收人", "Taken over by"), { required: true, max: 12 }),
      slot("witness", "text", L("監交人", "监交人", "Witness"), { max: 12 }),
      slot("department", "text", L("部門", "部门", "Department"), { max: 16 }),
      slot("lastDay", "date", L("交接日期", "交接日期", "Handover date")),
      slot("items", "list", L("交接事項", "交接事项", "Work"), {
        fields: [
          slot("item", "text", L("事項", "事项", "Task"), { required: true, max: 16 }),
          slot("detail", "lines", L("現況與下一步", "现状与下一步", "Status and next step"), { max: 50 }),
          slot("due", "text", L("期限", "期限", "Due"), { max: 10 }),
        ],
      }),
      slot("assets", "list", L("物品與檔案", "物品与文件", "Things and files"), {
        fields: [slot("item", "text", L("名稱", "名称", "Item"), { required: true, max: 20 }), slot("detail", "text", L("數量或位置", "数量或位置", "Amount or place"), { max: 30 })],
      }),
      S.note,
      S.date,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        {
          from: "陳可", to: "林予安", witness: "周主任", department: "設計部", lastDay: "2027-03-31", date: "2027-03-31",
          items: [
            { item: "首頁改版", detail: "視覺稿已定案，待工程切版；下週二與前端對齊動效。", due: "04-15" },
            { item: "會員週活動頁", detail: "文案已確認，缺商品圖 12 張，已向行銷索取。", due: "04-08" },
            { item: "設計系統 2.0", detail: "按鈕、表單完成，表格元件進行中。", due: "05-30" },
          ],
          assets: [
            { item: "筆記型電腦與充電器", detail: "1 組，編號 D-0148" },
            { item: "設計原始檔", detail: "共用硬碟 / 設計部 / 2027" },
            { item: "會議室門禁卡", detail: "1 張" },
          ],
          note: "帳號權限已於交接當日轉移完成，後續問題請於兩週內提出。",
        },
        {
          from: "陈可", to: "林予安", witness: "周主管", department: "设计部", lastDay: "2027-03-31", date: "2027-03-31",
          items: [
            { item: "首页改版", detail: "视觉稿已定稿，待开发切图；下周二与前端对齐动效。", due: "04-15" },
            { item: "会员周活动页", detail: "文案已确认，缺商品图 12 张，已向市场部索取。", due: "04-08" },
            { item: "设计系统 2.0", detail: "按钮、表单完成，表格组件进行中。", due: "05-30" },
          ],
          assets: [
            { item: "笔记本电脑与充电器", detail: "1 套，编号 D-0148" },
            { item: "设计源文件", detail: "共享盘 / 设计部 / 2027" },
            { item: "会议室门禁卡", detail: "1 张" },
          ],
          note: "账号权限已于交接当日转移完成，后续问题请在两周内提出。",
        },
        {
          from: "Kay Chen", to: "Ian Lin", witness: "Ms. Zhou", department: "Design", lastDay: "2027-03-31", date: "2027-03-31",
          items: [
            { item: "Homepage redesign", detail: "Visuals signed off, waiting for front-end. Align the motion next Tuesday.", due: "15 Apr" },
            { item: "Member week page", detail: "Copy is final. Twelve product photos missing, marketing has been asked.", due: "8 Apr" },
            { item: "Design system 2.0", detail: "Buttons and forms done, tables in progress.", due: "30 May" },
          ],
          assets: [
            { item: "Laptop and charger", detail: "1 set, no. D-0148" },
            { item: "Design source files", detail: "Shared drive / Design / 2027" },
            { item: "Meeting room key card", detail: "1" },
          ],
          note: "Accounts and permissions were transferred on the day of the handover. Please raise open questions within two weeks.",
        },
      ),
  ),
  doc(
    "doc-iou",
    L("借據", "借条", "Loan note (IOU)"),
    [
      slot("borrower", "text", L("借款人", "借款人", "Borrower"), { required: true, max: 12 }),
      idNumber("borrowerId", L("借款人證號", "借款人证件号", "Borrower's ID no.")),
      slot("lender", "text", L("出借人", "出借人", "Lender"), { required: true, max: 12 }),
      idNumber("lenderId", L("出借人證號", "出借人证件号", "Lender's ID no.")),
      slot("amount", "money", L("金額", "金额", "Amount"), { required: true }),
      CURRENCY,
      slot("purpose", "text", L("用途", "用途", "Purpose"), { max: 24 }),
      slot("due", "date", L("還款日期", "还款日期", "Repay by")),
      slot("interest", "text", L("利息約定", "利息约定", "Interest"), { max: 24 }),
      slot("method", "text", L("還款方式", "还款方式", "How it is repaid"), { max: 30 }),
      S.date,
      S.place,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { borrower: "吳宇航", borrowerId: "A12****789", lender: "沈清和", lenderId: "B22****456", amount: 50000, currency: "TWD", purpose: "支付房屋裝修尾款", due: "2027-09-30", interest: "無息", method: "分五期，每月 30 日匯款 10,000 元", date: "2027-03-30", place: "臺北市" },
        { borrower: "吴宇航", borrowerId: "3301**********0148", lender: "沈清和", lenderId: "3301**********0126", amount: 20000, currency: "CNY", purpose: "支付房屋装修尾款", due: "2027-09-30", interest: "无息", method: "分五期，每月 30 日转账 4,000 元", date: "2027-03-30", place: "杭州市" },
        { borrower: "Owen Wu", borrowerId: "D-000-0148", lender: "Claire Shen", amount: 2500, currency: "USD", purpose: "the last payment for the kitchen renovation", due: "2027-09-30", interest: "none", method: "five monthly transfers of $500 on the 30th", date: "2027-03-30", place: "Portland, OR" },
      ),
  ),
  doc(
    "doc-receipt",
    L("收據", "收条", "Receipt"),
    [
      slot("number", "text", L("編號", "编号", "No."), { max: 16 }),
      slot("payer", "text", L("付款人", "付款人", "Received from"), { required: true, max: 16 }),
      slot("payee", "text", L("收款人", "收款人", "Received by"), { required: true, max: 16 }),
      slot("amount", "money", L("金額", "金额", "Amount"), { required: true }),
      CURRENCY,
      slot("for", "text", L("款項內容", "款项内容", "For"), { required: true, max: 30 }),
      slot("method", "text", L("付款方式", "付款方式", "Paid by"), { max: 14 }),
      S.date,
      slot("contact", "text", L("聯絡電話", "联系电话", "Phone"), { max: 24 }),
      S.note,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { number: "R-2027-0148", payer: "青禾設計", payee: "許知夏", amount: 12800, currency: "TWD", for: "三月份平面設計外包費用", method: "銀行轉帳", date: "2027-03-31", contact: "0900-000-172" },
        { number: "R-2027-0148", payer: "青禾设计", payee: "许知夏", amount: 3200, currency: "CNY", for: "三月份平面设计外包费用", method: "银行转账", date: "2027-03-31", contact: "139-0000-0172" },
        { number: "R-2027-0148", payer: "Greenfield Design", payee: "Summer Xu", amount: 840.5, currency: "USD", for: "Freelance graphic design, March", method: "Bank transfer", date: "2027-03-31", contact: "+1 555 010 0172" },
      ),
  ),
  doc(
    "doc-minutes",
    L("會議記錄", "会议纪要", "Meeting minutes"),
    [
      slot("title", "text", L("會議名稱", "会议名称", "Meeting"), { required: true, max: 24 }),
      S.date,
      S.time,
      S.place,
      slot("chair", "text", L("主席", "主持人", "Chair"), { max: 12 }),
      slot("recorder", "text", L("記錄", "记录人", "Minutes by"), { max: 12 }),
      slot("attendees", "text", L("出席", "出席", "Present"), { max: 80 }),
      slot("absent", "text", L("請假", "请假", "Absent"), { max: 40 }),
      slot("topics", "list", L("討論事項", "讨论事项", "Discussion"), {
        fields: [slot("title", "text", L("議題", "议题", "Topic"), { required: true, max: 24 }), slot("points", "list", L("摘要", "摘要", "Points"))],
      }),
      slot("decisions", "list", L("決議", "决议", "Decisions")),
      slot("actions", "list", L("待辦事項", "待办事项", "Actions"), {
        fields: [
          slot("task", "text", L("事項", "事项", "Task"), { required: true, max: 30 }),
          slot("owner", "text", L("負責人", "负责人", "Owner"), { max: 10 }),
          slot("due", "text", L("期限", "期限", "Due"), { max: 10 }),
        ],
      }),
      slot("next", "text", L("下次會議", "下次会议", "Next meeting"), { max: 40 }),
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        {
          title: "春季新品上市 第三次籌備會議", date: "2027-02-24", time: "14:00–15:20", place: "六樓 河岸會議室", chair: "周主任", recorder: "陳可", attendees: "周主任、林予安、陳可、吳凱、許知夏", absent: "王溪（出差）",
          topics: [
            { title: "包裝打樣", points: ["第二版打樣的米白色偏黃，請印刷廠以色票 7401 重新調整。", "提把加厚後承重 3 公斤測試通過。"] },
            { title: "上市活動", points: ["門市試飲改為兩個週末，避開連假人潮。", "預算上限維持 18 萬元，海報印量減半，改做電子版。"] },
          ],
          decisions: ["上市日期訂為 4 月 10 日（週六）。", "包裝採用第三版，3 月 5 日前完成簽樣。"],
          actions: [
            { task: "與印刷廠確認色票並寄回樣品", owner: "林予安", due: "03-01" },
            { task: "完成門市試飲排班", owner: "吳凱", due: "03-08" },
            { task: "更新活動頁與社群圖", owner: "許知夏", due: "03-12" },
          ],
          next: "3 月 10 日（週三）14:00，同一地點",
        },
        {
          title: "春季新品上市 第三次筹备会议", date: "2027-02-24", time: "14:00–15:20", place: "六层 河岸会议室", chair: "周主管", recorder: "陈可", attendees: "周主管、林予安、陈可、吴凯、许知夏", absent: "王溪（出差）",
          topics: [
            { title: "包装打样", points: ["第二版打样的米白色偏黄，请印刷厂以色号 7401 重新调整。", "提手加厚后承重 3 公斤测试通过。"] },
            { title: "上市活动", points: ["门店试饮改为两个周末，避开假期人流。", "预算上限维持 4 万元，海报印量减半，改做电子版。"] },
          ],
          decisions: ["上市日期定为 4 月 10 日（周六）。", "包装采用第三版，3 月 5 日前完成签样。"],
          actions: [
            { task: "与印刷厂确认色号并寄回样品", owner: "林予安", due: "03-01" },
            { task: "完成门店试饮排班", owner: "吴凯", due: "03-08" },
            { task: "更新活动页与社群图", owner: "许知夏", due: "03-12" },
          ],
          next: "3 月 10 日（周三）14:00，同一地点",
        },
        {
          title: "Spring launch, third planning meeting", date: "2027-02-24", time: "14:00–15:20", place: "Riverside room, floor 6", chair: "Ms. Zhou", recorder: "Kay Chen", attendees: "Ms. Zhou, Ian Lin, Kay Chen, Kai Wu, Summer Xu", absent: "Sam Wang (travelling)",
          topics: [
            { title: "Packaging proofs", points: ["The cream colour of proof 2 is too yellow. The printer will match it to swatch 7401.", "The thicker handle passed the 3 kg test."] },
            { title: "Launch weekend", points: ["Tastings move to two weekends and stay clear of the holiday.", "The budget stays at $6,000. Half the posters, more digital."] },
          ],
          decisions: ["Launch on Saturday, 10 April.", "Packaging version 3 it is; sign-off by 5 March."],
          actions: [
            { task: "Confirm the swatch with the printer and return the sample", owner: "Ian Lin", due: "1 Mar" },
            { task: "Finish the tasting rota", owner: "Kai Wu", due: "8 Mar" },
            { task: "Update the event page and social pictures", owner: "Summer Xu", due: "12 Mar" },
          ],
          next: "Wednesday, 10 March, 14:00, same room",
        },
      ),
  ),
  doc(
    "doc-statement",
    L("聲明書", "声明书", "Statement"),
    [
      slot("title", "text", L("標題", "标题", "Title"), { max: 14 }),
      slot("name", "text", L("聲明人", "声明人", "Name"), { required: true, max: 12 }),
      idNumber("idNumber", L("證件號碼", "证件号码", "ID no.")),
      slot("body", "lines", L("聲明內容", "声明内容", "Statement"), { required: true, max: 400, hint: L("空一行分段，每段自動編號", "空一行分段，每段自动编号", "Blank line between points; they are numbered") }),
      slot("contact", "text", L("聯絡方式", "联系方式", "Contact"), { max: 30 }),
      S.date,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { title: "聲明書", name: "沈清和", idNumber: "B22****456", body: "本人名下門號 0912-000-126 已於民國一一六年三月一日停用並完成退租。\n\n自停用日起，以該門號發送之任何訊息、登入或交易，均非本人所為。\n\n如因上述情事造成誤會或爭議，本人願提供電信公司之退租證明以供查核。", contact: "claire@example.com", date: "2027-03-15" },
        { title: "声明书", name: "沈清和", idNumber: "3301**********0126", body: "本人名下手机号 138-0000-0126 已于 2027 年 3 月 1 日停用并完成销户。\n\n自停用之日起，以该号码发送的任何信息、登录或交易，均非本人所为。\n\n如因上述情况造成误会或争议，本人愿提供运营商的销户证明以供核实。", contact: "claire@example.com", date: "2027-03-15" },
        { title: "Statement", name: "Claire Shen", idNumber: "D-000-0126", body: "My phone number +1 555 010 0126 was cancelled on 1 March 2027 and no longer belongs to me.\n\nMessages, sign-ins or payments made with this number since that day were not made by me.\n\nIf this causes any misunderstanding, I will provide the cancellation notice from my phone company.", contact: "claire@example.com", date: "2027-03-15" },
      ),
  ),
  doc(
    "doc-power-of-attorney",
    L("委託書", "委托书", "Power of attorney"),
    [
      slot("principal", "text", L("委託人", "委托人", "Principal"), { required: true, max: 12 }),
      idNumber("principalId", L("委託人證號", "委托人证件号", "Principal's ID no.")),
      slot("principalPhone", "text", L("委託人電話", "委托人电话", "Principal's phone"), { max: 20 }),
      slot("agent", "text", L("受託人", "受托人", "Agent"), { required: true, max: 12 }),
      idNumber("agentId", L("受託人證號", "受托人证件号", "Agent's ID no.")),
      slot("agentPhone", "text", L("受託人電話", "受托人电话", "Agent's phone"), { max: 20 }),
      slot("reason", "text", L("委託原因", "委托原因", "Reason"), { max: 30 }),
      slot("matters", "list", L("委託事項", "委托事项", "Matters"), { required: true }),
      slot("start", "date", L("有效期起", "有效期起", "Valid from")),
      slot("end", "date", L("有效期迄", "有效期止", "Valid until")),
      S.date,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { principal: "沈清和", principalId: "B22****456", principalPhone: "0912-000-126", agent: "吳宇航", agentId: "A12****789", agentPhone: "0912-000-148", reason: "因出國工作，無法親自辦理", matters: ["向戶政事務所申請戶籍謄本二份。", "代為簽收及領取上述文件。"], start: "2027-03-15", end: "2027-04-15", date: "2027-03-14" },
        { principal: "沈清和", principalId: "3301**********0126", principalPhone: "138-0000-0126", agent: "吴宇航", agentId: "3301**********0148", agentPhone: "138-0000-0148", reason: "因出国工作，无法亲自办理", matters: ["向不动产登记中心申请查询房屋登记信息。", "代为签收及领取上述文件。"], start: "2027-03-15", end: "2027-04-15", date: "2027-03-14" },
        { principal: "Claire Shen", principalId: "D-000-0126", principalPhone: "+1 555 010 0126", agent: "Owen Wu", agentId: "D-000-0148", agentPhone: "+1 555 010 0148", reason: "I am working abroad and cannot do this in person", matters: ["Request two certified copies of my residence record.", "Sign for and collect these documents."], start: "2027-03-15", end: "2027-04-15", date: "2027-03-14" },
      ),
  ),
  doc(
    "doc-employment",
    L("在職證明書", "在职证明", "Certificate of employment"),
    [
      slot("number", "text", L("文號", "编号", "Reference"), { max: 18 }),
      slot("employee", "text", L("員工姓名", "员工姓名", "Employee"), { required: true, max: 12 }),
      idNumber("idNumber", L("證件號碼", "证件号码", "ID no.")),
      slot("department", "text", L("部門", "部门", "Department"), { max: 14 }),
      slot("position", "text", L("職稱", "职位", "Position"), { max: 16 }),
      slot("since", "date", L("到職日期", "入职日期", "Employed since"), { required: true }),
      slot("salary", "text", L("薪資（可不填）", "收入（可不填）", "Salary (optional)"), { max: 24 }),
      slot("purpose", "text", L("用途", "用途", "Purpose"), { max: 24 }),
      slot("company", "text", L("公司名稱", "单位名称", "Company"), { required: true, max: 24 }),
      slot("companyId", "text", L("統一編號", "统一社会信用代码", "Registration no."), { max: 20 }),
      slot("address", "text", L("公司地址", "单位地址", "Address"), { max: 40 }),
      slot("contact", "text", L("聯絡人與電話", "联系人及电话", "Contact"), { max: 30 }),
      S.date,
    ],
    (l) =>
      pick<Record<string, unknown>>(
        l,
        { number: "人證字第 0148 號", employee: "陳語彤", idNumber: "A12****789", department: "設計部", position: "資深產品設計師", since: "2021-07-01", purpose: "申請簽證", company: "雲朵生活科技股份有限公司", companyId: "00000148", address: "臺北市松林路 21 號 6 樓", contact: "人力資源部 蘇小姐 02-5550-0172", date: "2027-03-15" },
        { number: "人证字〔2027〕0148 号", employee: "陈语彤", idNumber: "3301**********0148", department: "设计部", position: "资深产品设计师", since: "2021-07-01", purpose: "办理签证", company: "云朵生活科技有限公司", companyId: "91330000MA0000148X", address: "杭州市松林路 21 号 6 层", contact: "人力资源部 苏女士 0571-5550-0172", date: "2027-03-15" },
        { number: "HR-2027-0148", employee: "Nora Chen", idNumber: "D-000-0148", department: "Design", position: "Senior Product Designer", since: "2021-07-01", purpose: "a visa application", company: "Cloudlet Living Inc.", address: "21 Pine Road, Portland, OR 97200", contact: "Human Resources, +1 555 010 0172", date: "2027-03-15" },
      ),
  ),
];
