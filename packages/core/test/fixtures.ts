/** Synthetic-but-realistic OCR output: one OcrLine per text line, word boxes from character columns. */
import type { OcrPage } from "../src/index.ts";

export function page(text: string, pageNo = 1, opts: { confidence?: number; languages?: string[] } = {}): OcrPage {
  const raw = text.replace(/^\n+|\n+$/g, "").split("\n");
  const lineH = 1 / Math.max(raw.length + 2, 40);
  const lines = raw.flatMap((t, i) => {
    if (!t.trim()) return [];
    const y0 = +((i + 1) * lineH).toFixed(4);
    const y1 = +(y0 + lineH * 0.8).toFixed(4);
    const words: { text: string; box: [number, number, number, number]; confidence: number }[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) {
      const x0 = +(0.02 + m.index * 0.011).toFixed(4);
      const x1 = +Math.min(0.99, x0 + m[0].length * 0.011).toFixed(4);
      words.push({ text: m[0], box: [x0, y0, x1, y1], confidence: opts.confidence ?? 0.98 });
    }
    const box: [number, number, number, number] = [words[0]!.box[0], y0, words[words.length - 1]!.box[2], y1];
    return [{ text: t, box, words }];
  });
  return { page: pageNo, text: raw.join("\n"), lines, ...(opts.languages ? { languages: opts.languages } : {}) };
}

export const NOW = new Date("2026-12-21T09:00:00Z");

export const COSTCO = `
COSTCO WHOLESALE
#481 San Francisco
450 10th St
San Francisco, CA 94103
03/14/2026 10:42 AM
E  1234567  KS ORGANIC EGGS        8.99
E  987654   KS WATER 40PK          4.49
   555123   TIDE PODS 104CT       26.99 A
   112233   AVOCADO BAG            6.49
   445566   ROTISSERIE CHICKEN     4.99
   778899   KS PAPER TOWELS       24.99 A
SUBTOTAL                          76.94
TAX                                6.26
**** TOTAL                        83.20
VISA CARD ************4821        83.20
CHANGE DUE                         0.00
TOTAL NUMBER OF ITEMS SOLD = 6
Thank you! Please come again.
`;

export const TW_RECEIPT = `
全家便利商店
電子發票證明聯
2026-03-14 18:22:05
AB-12345678
隨機碼 8837   總計 120
賣方 12345678
台北市信義區松仁路100號
御飯糰 鮪魚     35
綠茶 600ml      25
關東煮          60
總計           120
現金           200
找零            80
`;

export const JP_RECEIPT = `
領収書
山田 太郎 様
¥3,300-
但し 書籍代として
上記正に領収いたしました
2026年3月14日
内訳
税抜金額 ¥3,000
消費税額(10%) ¥300
株式会社 さくら書店
東京都千代田区神田1-2-3
TEL 03-1234-5678
`;

export const W2 = `
Form W-2 Wage and Tax Statement 2025
Department of the Treasury - Internal Revenue Service
a Employee's social security number
XXX-XX-6789
b Employer identification number (EIN)
12-3456789
c Employer's name, address, and ZIP code
ACME INC
100 Main Street
Springfield, IL 62701
1 Wages, tips, other compensation    2 Federal income tax withheld
85,000.00                            12,345.00
e Employee's first name and initial   Last name
Jane A                                Doe
`;

export const PGE_BILL = `
PG&E
Pacific Gas and Electric Company
ENERGY STATEMENT
Account No: 1234567890-1
Statement Date: 11/16/2026
Due Date: 12/09/2026
Service For:
JANE DOE
123 MAIN ST
SAN FRANCISCO, CA 94110
Your Account Summary
Amount Due on Previous Statement            $98.12
Payment(s) Received Since Last Statement    -98.12
Previous Unpaid Balance                      $0.00
Current PG&E Electric Delivery Charges      $62.30
Current Gas Charges                         $55.12
Total Amount Due                           $117.42
Billing Period: 10/15/2026 - 11/13/2026
`;

export const LEASE = `
RESIDENTIAL LEASE AGREEMENT
This Lease Agreement is made on December 1, 2025 between Oak Properties LLC ("Landlord")
and Jane Smith ("Tenant").
Premises: 123 Main Street, Apt 4B, San Francisco, CA 94110
Term: January 1, 2026 to December 31, 2026
Monthly Rent: $2,400.00
Security Deposit: $3,600.00
Either party may terminate this lease by giving 60 days written notice before the end of the term.
Pets: No pets allowed without prior written consent of Landlord.
`;

export const PASSPORT = `
PASSPORT
Type P   Country Code UTO   Passport No. L898902C3
Surname ERIKSSON
Given Names ANNA MARIA
Nationality UTOPIAN
Date of Birth 12 AUG 1974
Sex F
Date of Expiry 15 APR 2012
P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<
L898902C36UTO7408122F1204159ZE184226B<<<<<10
`;

export const CN_ID = `
姓名 王小明
性别 男 民族 汉
出生 1949年12月31日
住址 北京市朝阳区建国路88号
公民身份号码 11010519491231002X
`;
