import { describe, expect, it } from "vitest";
import type { Locale } from "@freedomscan/schema";
import { processCapture } from "../src/index.ts";
import { NOW, page } from "./fixtures.ts";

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
jane.doe@acme.com
Tel: +1 415-555-0123
www.acme.com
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
  it("exam paper (zh-Hant)", () => {
    const { r, v } = run("exam");
    expect(r.fileName).toBe("2026-12-18 數學 試卷");
    expect(v).toMatchObject({ subject: "數學", date: "2026-12-18", score: 92, questionCount: 3 });
  });
  it("business card", () => {
    const { r, v } = run("card");
    expect(r.meta.type).toBe("business_card");
    expect(r.folderKey).toBeNull();
    expect(v).toMatchObject({ name: "Jane Doe", title: "Senior Product Manager", email: "jane.doe@acme.com", phone: "+1 415-555-0123", website: "www.acme.com" });
  });
  it("contract with auto-renewal and notice", () => {
    const { v } = run("contract");
    expect(v).toMatchObject({ parties: ["Acme Inc", "Brightline Design LLC"], title: "Services Agreement", effectiveDate: "2026-03-01", expiryDate: "2027-02-28", renewal: "auto", noticePeriodDays: 30, noticeDeadline: "2027-01-29", amount: 12000 });
  });
  it("medical record and certificate", () => {
    expect(run("medical").v).toMatchObject({ institution: "Stanford Health Care", date: "2026-12-10", physician: "Sarah Chen, MD" });
    const { r, v } = run("cert");
    expect(r.fileName).toBe("2026-06-01 Certificate of Completion");
    expect(v).toMatchObject({ issuer: "American Red Cross", holder: "Jane Doe", date: "2026-06-01" });
  });
});
