import { describe, expect, it } from "vitest";
import type { Locale } from "@freedomscan/schema";
import { extractFields, processCapture } from "../src/index.ts";
import { CN_EXPORT, grid, NOW, page, TW_IMPORT, US_ENTRY } from "./fixtures.ts";

const T: Record<string, [string, Locale]> = {
  invoice: [`INVOICE
Brightline Design LLC
Invoice #: INV-2026-0042
Invoice Date: 11/30/2026
Bill To: Acme Inc
Due Date: 12/30/2026
Description                 Amount
Logo design              1,200.00
Subtotal                 1,200.00
Tax                         99.00
Total Due              $1,299.00`, "en"],
  bank: [`Chase
CHASE BANK STATEMENT
Account Number: XXXXXXXX4321
Statement Period: 11/01/2026 - 11/30/2026
Beginning Balance        $5,210.33
Deposits and Additions   $4,000.00
Ending Balance           $6,102.10`, "en"],
  paystub: [`ACME INC
EARNINGS STATEMENT
Pay Period: 12/01/2026 - 12/14/2026
Pay Date: 12/19/2026
Gross Pay        3,269.23      YTD 85,000.00
Net Pay          2,401.77      YTD 61,500.00`, "en"],
  inscard: [`Blue Shield of California
Member Name: JANE DOE
Member ID: XYZ123456789
Group No: 000123
Valid Thru 12/27`, "en"],
  policy: [`State Farm
AUTO POLICY DECLARATIONS
Policy Number: 123 4567-B01-55
Named Insured: Jane Doe
Policy Period: 01/15/2026 to 07/15/2027
Total Premium: $842.50`, "en"],
  warranty: [`Sony Warranty Card
Product: WH-1000XM5 Headphones
Model No: WH1000XM5
Serial No: 5123456
Date of Purchase: 03/14/2026
Warranty Period: 1 year limited warranty
Dealer: Best Buy`, "en"],
  exam: [`國中數學 期末考試卷
日期：2026-12-18
得分：92
1. 計算 3+5=?
2. 解方程式 x+2=5
3. 化簡 2(x+1)`, "zh-Hant"],
  card: [`Jane Doe
Senior Product Manager
Acme Inc
jane.doe@example.com
Tel: +1 415-555-0123
www.example.com
100 Main Street, Suite 200`, "en"],
  contract: [`SERVICES AGREEMENT
This Services Agreement is entered into as of March 1, 2026 between Acme Inc ("Client") and Brightline Design LLC ("Contractor").
The term ends on February 28, 2027 and shall automatically renew for successive one-year terms unless either party gives 30 days written notice.
Fees: $12,000.00`, "en"],
  medical: [`Stanford Health Care
After Visit Summary
Date of Visit: 12/10/2026
Provider: Sarah Chen, MD
Diagnosis: Acute bronchitis`, "en"],
  cert: [`CERTIFICATE OF COMPLETION
This is to certify that Jane Doe has successfully completed
Advanced First Aid
Issued by: American Red Cross
Date: 06/01/2026`, "en"],
};

const run = (name: string) => {
  const [text, locale] = T[name]!;
  const r = processCapture({ pages: [page(text)], locale, region: "intl-us", now: NOW });
  const v = Object.fromEntries(r.meta.fields.map((f) => [f.key, f.value]));
  return { r, v };
};

describe("more document types", () => {
  it("invoice", () => {
    const { r, v } = run("invoice");
    expect(r.meta.type).toBe("invoice");
    expect(v).toMatchObject({ issuer: "Brightline Design LLC", recipient: "Acme Inc", issueDate: "2026-11-30", dueDate: "2026-12-30", amount: 1299 });
  });
  it("bank statement", () => {
    const { r, v } = run("bank");
    expect(r.fileName).toBe("2026-11 Chase Statement");
    expect(v).toMatchObject({ bank: "Chase", accountLast4: "4321", period: "2026-11-01/2026-11-30", openingBalance: 5210.33, closingBalance: 6102.1 });
  });
  it("pay stub (current amounts, not YTD)", () => {
    const { v } = run("paystub");
    expect(v).toMatchObject({ employer: "Acme Inc", payDate: "2026-12-19", grossPay: 3269.23, netPay: 2401.77 });
  });
  it("insurance card and policy", () => {
    expect(run("inscard").v).toMatchObject({ memberId: "XYZ123456789", insured: "Jane Doe", validUntil: "2027-12-31" });
    const { r, v } = run("policy");
    expect(r.meta.sensitivity).toBe("sensitive");
    expect(v).toMatchObject({ insurer: "State Farm", kind: "auto", insured: "Jane Doe", period: "2026-01-15/2027-07-15", premium: 842.5, renewalDate: "2027-07-15" });
    expect(r.meta.reminders.map((x) => x.kind)).toEqual(["insurance_renewal"]);
  });
  it("warranty with a duration", () => {
    const { r, v } = run("warranty");
    expect(v).toMatchObject({ brand: "Sony", model: "WH1000XM5", serialNumber: "5123456", purchaseDate: "2026-03-14", warrantyExpiry: "2027-03-14", purchasePlace: "Best Buy" });
    expect(r.meta.reminders.map((x) => [x.kind, x.dueDate])).toEqual([["warranty_expiry", "2027-03-14"]]);
  });
  it("exam paper: empty blanks and the name of a class are no subject", () => {
    const subject = (head: string) => {
      const text = `Unit 5 Quiz\n${head}\n1. My sister ___ to school by bus every day.\n2. There ___ some milk in the fridge.`;
      return processCapture({ pages: [page(text)], locale: "en", region: "intl-us", now: NOW, mode: "exam_paper" }).meta.fields.find((f) => f.key === "subject")?.value;
    };
    expect(subject("Name: ______  Class: ______  Date: ______")).toBeUndefined();
    expect(subject("Name:\nClass:\nDate:")).toBeUndefined();
    expect(subject("Class: 7B")).toBeUndefined();
    expect(subject("Class: Biology")).toBe("Biology");
    expect(subject("Subject: Robotics")).toBe("Robotics");
  });

  it("exam paper (zh-Hant)", () => {
    const { r, v } = run("exam");
    expect(r.fileName).toBe("2026-12-18 數學 考卷");
    expect(v).toMatchObject({ subject: "數學", date: "2026-12-18", score: 92, questionCount: 3 });
    const heading = processCapture({ pages: [page("示範國中 八年級\n數學科考卷\n班級：3　姓名：")], locale: "zh-Hant", region: "intl-us", now: NOW });
    expect([heading.meta.type, heading.fileName.slice(11)]).toEqual(["exam_paper", "數學 考卷"]);
  });
  it("business card", () => {
    const { r, v } = run("card");
    expect(r.meta.type).toBe("business_card");
    expect(r.folderKey).toBeNull();
    expect(v).toMatchObject({ name: "Jane Doe", title: "Senior Product Manager", email: "jane.doe@example.com", phone: "+1 415-555-0123", website: "www.example.com" });
  });
  it("business card: tells the person from the company, wherever they stand", () => {
    const of = (text: string, locale: Locale = "zh-Hant") => {
      const p = page(text);
      return Object.fromEntries(extractFields({ type: "business_card", pages: [p], locale, region: "intl-us" }).map((f) => [f.key, f.value]));
    };
    // The person first and largest, the firm below.
    expect(of("Alex Specimen\nSenior Sales Manager\nExample Trading Ltd.\nMobile +1 (202) 555-0143\nalex.specimen@example.com", "en")).toMatchObject({ name: "Alex Specimen", company: "Example Trading Ltd", title: "Senior Sales Manager" });
    // Two languages on one side: the firm as the person is written.
    expect(of("SPECIMEN TECHNOLOGY CO., LTD.\n樣本科技股份有限公司\n林範例\n產品經理\n手機0900-000-123\nsample.lin@example.com")).toMatchObject({ name: "林範例", company: "樣本科技股份有限公司", title: "產品經理" });
    // A firm that does not sign as one, and both names of the person.
    expect(of("範例設計\n王小明\nXiaoming Wang\n資深設計師\n電話 02-2345-6789\nxiaoming@example.com")).toMatchObject({ name: "王小明", company: "範例設計" });
    // An address that begins with the word for company is no firm.
    expect(of("範例文創股份有限公司\n歐陽小明\n業務經理\n總公司：台北市範例區測試路1號")).toMatchObject({ name: "歐陽小明", company: "範例文創股份有限公司", address: "台北市範例區測試路1號" });
    // Labels are not part of what they stand for.
    expect(of("林雅婷\n範例設計有限公司\n職稱：專案經理\n地址 台北市範例區測試路 1 號 3 樓")).toMatchObject({ title: "專案經理", address: "台北市範例區測試路 1 號 3 樓" });
    expect(of("Jordan Parker\nExample Instruments Inc.\nSales Manager\nAdd: 12 Sample Road, Suite 400, Springfield", "en").address).toBe("12 Sample Road, Suite 400, Springfield");
    expect(of("Jordan Parker\nExample Instruments Inc.\nSales Manager\n12 Adder Street, Suite 400, Springfield", "en").address).toBe("12 Adder Street, Suite 400, Springfield");
  });
  it("a short letter that says whom to call is no business card", () => {
    const typeOf = (text: string, locale: Locale) => processCapture({ pages: [page(text)], locale, region: "intl-us", now: NOW }).meta.type;
    const korean = typeOf(
      `한빛문화재단 · 서울특별시 예시구 가나로 12길 34
2026년 1월 1일
김하늘 선생님께,
안녕하십니까. 새해 복 많이 받으시고 늘 건강하시기를 기원합니다. 지난해 저희 재단의 도서관 사
업에 보내 주신 따뜻한 관심과 후원에 깊이 감사드립니다.
오는 3월 14일 토요일 오후 2시에 후원자 모임을 엽니다. 참석 여부를 2월 20일까지 전화(02-
0000-1234)나 이메일(hello@example.com)로 알려 주시면 자리를 마련하겠습니다.
감사합니다.
한빛문화재단 이사장 박서준 드림`,
      "zh-Hant",
    );
    expect(korean).toBe("other");
    const english = typeOf(
      `Harbour View Library
Hello Jordan,
thank you for the books you sent us last week, the children have already read three of them.
We would love to show you the new reading room, please call 555 0100 1234 or write to us at
hello@example.com whenever it suits you.
Best wishes, Alex`,
      "en",
    );
    expect(english).toBe("other");
    // One long line is an address.
    expect(typeOf("範例設計有限公司\n林雅婷\n專案經理\n台北市範例區測試路 1 號 3 樓之 2（範例大樓，捷運範例站 2 號出口左轉 50 公尺）\n電話 02-2345-6789\nlin@example.com", "zh-Hant")).toBe("business_card");
  });
  it("contract with auto-renewal and notice", () => {
    const { v } = run("contract");
    expect(v).toMatchObject({ parties: ["Acme Inc", "Brightline Design LLC"], title: "Services Agreement", effectiveDate: "2026-03-01", expiryDate: "2027-02-28", renewal: "auto", noticePeriodDays: 30, noticeDeadline: "2027-01-29", amount: 12000 });
  });
  it("contract in two languages: each party once, also when the label between the names is misread", () => {
    const of = (a: string, b: string) => {
      const text = `技术服务合同\nTECHNICAL SERVICE AGREEMENT\n甲方（委托方）：${a}\n地址：样本省样本市测试路1号\n乙方（服务方）：${b}\n地址：示例省示例市演示大道99号\n签订日期：2026-01-01`;
      const r = processCapture({ pages: [page(text)], locale: "zh-Hans" as Locale, now: NOW, region: "cn", mode: "contract" });
      return { name: r.fileName, parties: r.meta.fields.find((f) => f.key === "parties")?.value };
    };
    const right = { name: "2026-01-01 合同 样本测试有限公司", parties: ["样本测试有限公司", "示例信息技术有限公司"] };
    expect(of("样本测试有限公司  Party A: Specimen Testing Co., Ltd.", "示例信息技术有限公司  Party B: Example Information Technology Co., Ltd.")).toEqual(right);
    expect(of("样本测试有限公司 Party A- Spccimen Testing Co. Ltd", "示例信息技术有限公司 Party B- Exampie Information Technology")).toEqual(right);
    expect(of("样本测试有限公司 Puriy A-Sμximn Tustimg Cu Ladl", "示例信息技术有限公司（样本） Farty D Example")).toEqual(right);
    // A name that is written in both scripts stays whole.
    expect(of("样本ABC测试有限公司", "Example 示例 Studio").parties).toEqual(["样本ABC测试有限公司", "Example 示例 Studio"]);
  });

  it("does not take the labels of a signature block for parties", () => {
    const of = (...block: string[]) => {
      const text = ["服務合約", "甲方：範例股份有限公司", "乙方：樣本資訊有限公司", "本合約自 2026 年 1 月 1 日起生效。", ...block].join("\n");
      return processCapture({ pages: [page(text)], locale: "zh-Hant", mode: "contract", region: "intl-us", now: NOW }).meta.fields.find((f) => f.key === "parties")?.value;
    };
    const both = ["範例股份有限公司", "樣本資訊有限公司"];
    expect(of("甲方（蓋章）：", "乙方（蓋章）：")).toEqual(both);
    expect(of("甲方（蓋章）： 乙方（蓋章）：", "日期： 日期：")).toEqual(both);
    expect(of("甲方（蓋章）：", "代表：", "乙方（蓋章）：", "代表：")).toEqual(both);
    expect(of("甲方：（簽章）", "法定代表人：", "乙方：乙方簽章")).toEqual(both);
    // a third party below its label is one
    expect(of("丙方（保證人）：", "王小明")).toEqual([...both, "王小明"]);
  });

  it("takes the paper's own title, not that of the window it was shown in", () => {
    const paper = ["技术服务合同（样本）", "甲方：样本科技有限公司", "乙方：示例软件有限公司", "本合同自 2026 年 11 月 3 日起生效。", "一、服务内容见附件。", "二、付款方式见附件。"];
    const title = (...top: string[]) => extractFields({ type: "contract", pages: [page([...top, ...paper].join("\n"))], locale: "zh-Hans", region: "cn" }).find((f) => f.key === "title")?.value;
    expect(title()).toMatch(/^技术服务合同/);
    for (const top of [["合同样本.pdf   SPECIMEN"], ["合同样本.pdf - Reader", "文件 编辑 视图"], ["File  Edit  View", "contract-2026.docx"]]) expect(title(...top)).toBe(title());
    // What the paper itself says about a file stays.
    expect(title("附件：报价单合同.pdf")).toContain("报价单合同");
  });
  it("medical record and certificate", () => {
    expect(run("medical").v).toMatchObject({ institution: "Stanford Health Care", date: "2026-12-10", physician: "Sarah Chen, MD" });
    const { r, v } = run("cert");
    expect(r.fileName).toBe("2026-06-01 Certificate of Completion");
    expect(v).toMatchObject({ issuer: "American Red Cross", holder: "Jane Doe", date: "2026-06-01" });
  });
});

describe("customs papers", () => {
  const read = (text: string, locale: Locale, region: "cn" | "intl-us" = "cn") => {
    const r = processCapture({ pages: [grid(text)], mode: "customs", locale, region, now: NOW });
    return { name: r.fileName, fields: Object.fromEntries((r.meta.fields ?? []).map((f) => [f.key, f.value])), review: r.needsReview };
  };

  it("reads the boxes of a Chinese export declaration and names it by the day it was declared", () => {
    const r = read(CN_EXPORT, "zh-Hans");
    expect(r.fields).toEqual({
      formName: "出口货物报关单",
      formNumber: "310120260123456789",
      date: "2026-11-30",
      sender: "样本测试有限公司",
      recipient: "SPECIMEN TRADING LTD",
    });
    expect(r.name).toBe("2026-11-30 出口货物报关单");
    expect(r.review).toBe(false);
  });

  it("reads small print that came out with gaps and a wrong letter", () => {
    const r = read(CN_EXPORT.replace("境内发货人", "境内发赁人").replace("申报日期 ", "中报 日期").replace("20261130", "202611 30").replace("样本测试有限公司9131", "样本测试有限公 司9131"), "zh-Hans");
    expect(r.fields).toMatchObject({ date: "2026-11-30", sender: "样本测试有限公司" });
  });

  it("does not take the next label for the value of an empty box", () => {
    const empty = (v: string) => " ".repeat(v.length);
    const r = read(CN_EXPORT.replace("样本测试有限公司91310000MA1K0TEST0", empty).replace("SPECIMEN TRADING LTD.", empty), "zh-Hans");
    expect(r.fields).not.toHaveProperty("sender");
    expect(r.fields).not.toHaveProperty("recipient");
  });

  it("reads a Taiwanese import declaration, years of the Republic included", () => {
    expect(read(TW_IMPORT, "zh-Hant").fields).toMatchObject({ formName: "進口報單", formNumber: "AA/15/123/45678", date: "2026-11-30", recipient: "樣本貿易股份有限公司" });
  });

  it("reads a US entry summary", () => {
    expect(read(US_ENTRY, "en", "intl-us").fields).toMatchObject({ formNumber: "ABC-1234567-8", date: "2026-11-28", recipient: "SPECIMEN TRADING LTD" });
  });
});

describe("what a form still wants", () => {
  const wanted = (text: string) => extractFields({ type: "form", pages: [grid(text)], locale: "zh-Hant", region: "cn", now: NOW }).find((f) => f.key === "fields")?.value;

  it("lists the blanks, not the boxes that are filled in", () => {
    expect(
      wanted(`
              入會申請表
姓名：   王小明        電話：
地址：
緊急聯絡人：____________
介紹人：
陳大同
`),
    ).toEqual(["電話", "地址", "緊急聯絡人"]);
  });
});
