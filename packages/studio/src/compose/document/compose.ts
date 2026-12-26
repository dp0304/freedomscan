/** The eight documents as parts, in three languages. No drawing here. */
import { formatDate, hanDigits, hanNumber, moment, weekday } from "../kit/date.ts";
import type { Span } from "../kit/rich.ts";
import { LEAVE_KINDS } from "../registry/documents.ts";
import { L } from "../registry/slots.ts";
import type { DocumentContent, DocumentId, Lang, LocalText } from "../types.ts";
import type { Cell, Part, Signer } from "./parts.ts";
import { amountInFigures, amountInWords } from "./words.ts";

export type Era = "ad" | "roc";
export interface Reader {
  lang: Lang;
  era: Era;
  text(key: string): string;
  list(key: string): readonly Record<string, unknown>[];
  strings(key: string): readonly string[];
  /** Any date or free text, in the style of the document. */
  date(key: string, style?: "plain" | "formal"): string;
  /** With the day of the week. */
  day(key: string): string;
  number(key: string): number | null;
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : "");

export function reader(content: DocumentContent, lang: Lang, era: Era): Reader {
  const text = (key: string): string => str(content[key]);
  const array = (key: string): readonly unknown[] => (Array.isArray(content[key]) ? (content[key] as readonly unknown[]) : []);
  const date = (key: string, style: "plain" | "formal" = "plain"): string => {
    const raw = text(key);
    if (era === "roc" && lang === "zh-Hant") {
      const m = /^\d{4}-\d{1,2}-\d{1,2}$/.test(raw) ? moment(raw) : null;
      if (m && m.year > 1911) return style === "formal" ? `中華民國${hanDigits(m.year - 1911)}年${hanNumber(m.month)}月${hanNumber(m.day)}日` : `民國 ${m.year - 1911} 年 ${m.month} 月 ${m.day} 日`;
    }
    return formatDate(raw, style, lang);
  };
  return {
    lang,
    era,
    text,
    date,
    list: (key) => array(key).filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null),
    strings: (key) => array(key).map((v) => (typeof v === "object" && v !== null ? str((v as Record<string, unknown>).text ?? (v as Record<string, unknown>).title) : str(v))).filter(Boolean),
    day(key) {
      const m = /^\d{4}-\d{1,2}-\d{1,2}$/.test(text(key)) ? moment(text(key)) : null;
      const d = date(key);
      if (!m) return d;
      return lang === "en" ? `${weekday(m, lang)}, ${d}` : `${d}（${weekday(m, lang, "short")}）`;
    },
    number(key) {
      const v = content[key];
      const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(/[,\s]/g, "")) : NaN;
      return Number.isFinite(n) ? n : null;
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------------------------

const W = {
  idNo: L("身分證字號", "身份证号", "ID no."),
  phone: L("電話", "电话", "Phone"),
  date: L("日期", "日期", "Date"),
  name: L("姓名", "姓名", "Name"),
  department: L("部門", "部门", "Department"),
  position: L("職稱", "职位", "Position"),
  signature: L("簽章", "签字", "Signature"),
} satisfies Record<string, LocalText>;

const t = (s: string): Span => ({ text: s });
const b = (s: string): Span => ({ text: s, weight: 700, whole: [...s].length <= 16 });
/** A value filled into running text: bold and underlined, with a little line on both sides. */
const fill = (s: string): Span => ({ text: `\u00a0${s}\u00a0`, weight: 700, underline: true, whole: [...s].length <= 16 });
/** Space for a value that is still missing: long enough to write into. */
const blank = (s: string, n = 8): Span => (s ? fill(s) : { text: "\u00a0".repeat(n * 3), underline: true });
const plain = (s: string): readonly Span[] => (s ? [t(s)] : []);

// ---------------------------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------------------------

function leave(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const kind = r.text("kind");
  const known = LEAVE_KINDS.some((k) => k.value === kind);
  const days = r.number("days");
  const start = r.day("start");
  const end = r.day("end");
  const total = days === null ? "" : lang === "en" ? `${days} ${days === 1 ? "day" : "days"}` : `共 ${days} 天`;
  const period =
    lang === "en"
      ? [t("From "), b(start || "…"), t(" to "), b(end || "…"), ...(total ? [t(`   (${total})`)] : [])]
      : [t("自 "), b(start || "　　　　"), t(w(" 起，至 ", " 起，至 ", "")), b(end || "　　　　"), t(w(" 止", " 止", "")), ...(total ? [t("，"), b(total)] : [])];
  const pair = (label: string, value: string): Cell => ({ label, spans: plain(value) });
  return [
    { kind: "title", text: w("請假單", "请假条", "Leave request") },
    { kind: "meta", ...(r.text("to") ? { left: lang === "en" ? `To: ${r.text("to")}` : `致：${r.text("to")}` } : {}), right: `${w("申請日期：", "申请日期：", "Date: ")}${r.date("date")}` },
    {
      kind: "form",
      pairs: 2,
      roomy: true,
      rows: [
        [pair(w("申請人", "申请人", "Name"), r.text("applicant")), pair(W.department[lang], r.text("department"))],
        [pair(W.position[lang], r.text("position")), pair(w("聯絡方式", "联系方式", "Contact"), r.text("contact"))],
        [{ label: w("假別", "请假类型", "Type of leave"), span: 3, ticks: [...LEAVE_KINDS.map((k) => ({ text: k.label[lang], on: k.value === kind })), ...(kind && !known ? [{ text: kind, on: true }] : [])] }],
        [{ label: w("請假期間", "请假时间", "Period"), span: 3, spans: period }],
        [{ label: w("事由", "事由", "Reason"), span: 3, spans: plain(r.text("reason")), lines: 6 }],
        [{ label: w("職務代理", "工作交接", "Cover"), span: 3, spans: plain(r.text("handover")), lines: 5 }],
      ],
    },
    {
      kind: "boxes",
      people: [
        { role: w("申請人簽名", "申请人签字", "Applicant"), picture: "signature" },
        { role: w("職務代理人", "交接人", "Covered by") },
        { role: w("部門主管", "部门主管", "Manager") },
        { role: w("人事", "人事", "Human resources") },
      ],
    },
  ];
}

function handover(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const items = r.list("items");
  const assets = r.list("assets");
  const cell = (o: Record<string, unknown>, key: string): string => str(o[key]);
  const people: Signer[] = [
    { role: w("移交人", "移交人", "Handed over by"), name: r.text("from"), picture: "signature" },
    { role: w("接收人", "接收人", "Taken over by"), name: r.text("to") },
    ...(r.text("witness") ? [{ role: w("監交人", "监交人", "Witness"), name: r.text("witness") }] : []),
  ];
  return [
    { kind: "title", text: w("工作交接單", "工作交接单", "Handover note") },
    {
      kind: "form",
      pairs: 2,
      rows: [
        [{ label: w("移交人", "移交人", "From"), spans: plain(r.text("from")) }, { label: w("接收人", "接收人", "To"), spans: plain(r.text("to")) }],
        [{ label: W.department[lang], spans: plain(r.text("department")) }, { label: w("交接日期", "交接日期", "Date"), spans: plain(r.date("lastDay") || r.date("date")) }],
      ],
    },
    ...(items.length
      ? [
          { kind: "heading", text: w("交接事項", "交接事项", "Work") } as const,
          {
            kind: "table",
            widths: [0.07, 0.24, 0.45, 0.13, 0.11],
            align: ["center", "left", "left", "center", "center"],
            head: ["#", w("事項", "事项", "Task"), w("現況與下一步", "现状与下一步", "Status and next step"), w("期限", "期限", "Due")],
            rows: items.map((o, i) => [String(i + 1), cell(o, "item"), cell(o, "detail"), cell(o, "due")]),
            tick: w("確認", "确认", "Done"),
          } as const,
        ]
      : []),
    ...(assets.length
      ? [
          { kind: "heading", text: w("物品與檔案", "物品与文件", "Things and files") } as const,
          {
            kind: "table",
            widths: [0.07, 0.37, 0.45, 0.11],
            align: ["center", "left", "left", "center"],
            head: ["#", w("名稱", "名称", "Item"), w("數量或位置", "数量或位置", "Amount or place")],
            rows: assets.map((o, i) => [String(i + 1), cell(o, "item"), cell(o, "detail")]),
            tick: w("確認", "确认", "Done"),
          } as const,
        ]
      : []),
    ...(r.text("note") ? [{ kind: "heading", text: w("備註", "备注", "Notes") } as const, { kind: "text", spans: plain(r.text("note")) } as const] : []),
    { kind: "text", soft: true, keep: true, spans: plain(w("以上事項已逐項交接清楚，由下列人員簽名確認。", "以上事项已逐项交接清楚，由下列人员签字确认。", "The points above were gone through one by one and are confirmed by:")) },
    { kind: "boxes", people },
  ];
}

const idText = (lang: Lang, id: string): string => (id ? (lang === "en" ? ` (ID no. ${id})` : `（${W.idNo[lang]}：${id}）`) : "");

function iou(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const amount = r.number("amount");
  const currency = r.text("currency") || (lang === "zh-Hans" ? "CNY" : lang === "en" ? "USD" : "TWD");
  const words = amount === null ? "" : amountInWords(amount, currency, lang);
  const figures = amount === null ? "" : amountInFigures(amount, currency, lang);
  const sum = words ? (lang === "en" ? `${words} (${figures})` : `${words}（${figures}）`) : "";
  const purpose = r.text("purpose");
  const [borrower, lender] = [r.text("borrower"), r.text("lender")];
  const opening: Span[] =
    lang === "en"
      ? [t("I, "), blank(borrower), t(", have today borrowed "), blank(sum, 12), t(" from "), blank(lender), t(`${purpose ? ` for ${purpose.replace(/^for /i, "")}` : ""}. I received the full amount when I signed this note.`)]
      : lang === "zh-Hans"
        ? [t(purpose ? `因${purpose}，借款人` : "借款人"), blank(borrower), t("今向出借人"), blank(lender), t("借到"), blank(sum, 12), t("，款项已于签立本借条时当场收讫。")]
        : [t(purpose ? `茲因${purpose}，借款人` : "茲有借款人"), blank(borrower), t("向出借人"), blank(lender), t("借得"), blank(sum, 12), t("，已於簽立本借據時當場收訖無誤。")];
  // The ID numbers stand at the signatures: in the sentence they would only tear its lines apart.
  const terms: Span[][] = [];
  const due = r.date("due");
  if (due) terms.push(lang === "en" ? [t("Repayment: in full by "), b(due), t(" at the latest.")] : [t(w("還款日期：最遲於 ", "还款日期：最迟于 ", "")), b(due), t(w(" 前全數清償。", " 前全部还清。", ""))]);
  if (r.text("interest")) terms.push([t(w("利息約定：", "利息约定：", "Interest: ")), b(r.text("interest")), t(lang === "en" ? "." : "。")]);
  if (r.text("method")) terms.push([t(w("還款方式：", "还款方式：", "How it is repaid: ")), t(ended(r.text("method"), lang))]);
  const details = (id: string): { label: string; value: string }[] => [{ label: W.idNo[lang], value: id }];
  return [
    { kind: "title", text: w("借據", "借条", "Loan note") },
    { kind: "text", spans: opening, indent: lang !== "en" },
    ...(terms.length ? [{ kind: "text", spans: plain(w("雙方約定如下：", "双方约定如下：", "We agree on the following:")), indent: lang !== "en", keep: true } as const, { kind: "points", items: terms, mark: lang === "en" ? "number" : "han" } as const] : []),
    ...(lang === "en" ? [] : [{ kind: "text", spans: plain(w("恐口說無憑，特立此據為證。", "恐口说无凭，立此借条为据。", "")), indent: true } as const]),
    {
      kind: "sign",
      people: [
        { role: w("借款人", "借款人", "Borrower"), name: borrower, picture: "signature", details: details(r.text("borrowerId")) },
        { role: w("出借人", "出借人", "Lender"), name: lender, details: details(r.text("lenderId")) },
      ],
    },
    { kind: "date", text: [r.text("place"), r.date("date", "formal")].filter(Boolean).join(lang === "en" ? ", " : "　"), align: "right" },
  ];
}

/** With a full stop at its end. */
const ended = (s: string, lang: Lang): string => (/[.。!！?？]$/.test(s) ? s : s + (lang === "en" ? "." : "。"));

export interface ReceiptText {
  title: string;
  number: string;
  date: string;
  sentence: Span[];
  words: string;
  figures: string;
  rows: { label: string; value: string }[];
  note: string;
  payee: string;
  contact: string;
  labels: { payee: string; phone: string; sum: string; copies: readonly [string, string]; cut: string; number: string };
}
export function receiptText(r: Reader): ReceiptText {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const amount = r.number("amount");
  const currency = r.text("currency") || (lang === "zh-Hans" ? "CNY" : lang === "en" ? "USD" : "TWD");
  return {
    title: w("收據", "收条", "Receipt"),
    number: r.text("number"),
    date: r.date("date"),
    sentence: lang === "en" ? [t("Received from "), blank(r.text("payer")), t(" for "), blank(r.text("for"), 12)] : [t(w("茲收到", "今收到", "")), blank(r.text("payer")), t(w("交付之", "交来的", "")), blank(r.text("for"), 12)],
    words: amount === null ? "" : amountInWords(amount, currency, lang),
    figures: amount === null ? "" : amountInFigures(amount, currency, lang),
    rows: [{ label: w("付款方式", "付款方式", "Paid by"), value: r.text("method") }].filter((x) => x.value),
    note: r.text("note"),
    payee: r.text("payee"),
    contact: r.text("contact"),
    labels: {
      payee: w("收款人簽章", "收款人签字", "Received by"),
      phone: w("聯絡電話", "联系电话", "Phone"),
      sum: w("金額", "金额", "Amount"),
      copies: [w("第一聯　付款人收執", "第一联　付款人留存", "Copy for the payer"), w("第二聯　收款人存根", "第二联　收款人留存", "Copy for the payee")],
      cut: w("沿虛線裁開", "沿虚线裁开", "Cut here"),
      number: w("編號", "编号", "No."),
    },
  };
}

function receipt(r: Reader): Part[] {
  const x = receiptText(r);
  return [
    { kind: "title", text: x.title },
    { kind: "meta", ...(x.number ? { left: `${x.labels.number} ${x.number}` } : {}), right: x.date },
    { kind: "text", spans: [...x.sentence, t(r.lang === "en" ? ":" : "，")], indent: r.lang !== "en" },
    { kind: "amount", label: x.labels.sum, words: x.words, figures: x.figures },
    ...x.rows.map((row): Part => ({ kind: "text", spans: [t(r.lang === "en" ? `${row.label}: ` : `${row.label}：`), b(row.value)] })),
    ...(x.note ? [{ kind: "text", spans: plain(x.note), soft: true } as const] : []),
    { kind: "sign", people: [{ role: x.labels.payee, name: x.payee, picture: "signature", details: x.contact ? [{ label: x.labels.phone, value: x.contact }] : [] }] },
  ];
}

function minutes(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const topics = r.list("topics");
  const decisions = r.strings("decisions");
  const actions = r.list("actions");
  const cell = (label: string, value: string, span = 1): Cell => ({ label, spans: plain(value), span });
  const rows: Cell[][] = [
    [cell(w("時間", "时间", "When"), [r.day("date"), r.text("time")].filter(Boolean).join("  ")), cell(w("地點", "地点", "Where"), r.text("place"))],
    [cell(w("主席", "主持人", "Chair"), r.text("chair")), cell(w("記錄", "记录人", "Minutes by"), r.text("recorder"))],
    ...(r.text("attendees") ? [[cell(w("出席", "出席", "Present"), r.text("attendees"), 3)]] : []),
    ...(r.text("absent") ? [[cell(w("請假", "请假", "Absent"), r.text("absent"), 3)]] : []),
  ];
  return [
    { kind: "title", text: r.text("title") || w("會議記錄", "会议纪要", "Meeting minutes"), sub: r.text("title") ? w("會議記錄", "会议纪要", "Meeting minutes") : "" },
    { kind: "form", pairs: 2, rows },
    ...(topics.length ? [{ kind: "heading", text: w("討論事項", "讨论事项", "Discussion") } as const] : []),
    ...topics.flatMap((o, i): Part[] => {
      const points = (Array.isArray(o.points) ? (o.points as unknown[]) : []).map(str).filter(Boolean);
      return [{ kind: "text", spans: [b(`${i + 1}.  ${str(o.title)}`)], keep: points.length > 0 }, ...(points.length ? [{ kind: "points", items: points.map(plain), mark: "dot" } as const] : [])];
    }),
    ...(decisions.length ? [{ kind: "heading", text: w("決議", "决议", "Decisions") } as const, { kind: "points", items: decisions.map(plain), mark: "check" } as const] : []),
    ...(actions.length
      ? [
          { kind: "heading", text: w("待辦事項", "待办事项", "Actions") } as const,
          {
            kind: "table",
            widths: [0.07, 0.52, 0.17, 0.13, 0.11],
            align: ["center", "left", "left", "center", "center"],
            head: ["#", w("事項", "事项", "Task"), w("負責人", "负责人", "Owner"), w("期限", "期限", "Due")],
            rows: actions.map((o, i) => [String(i + 1), str(o.task), str(o.owner), str(o.due)]),
            tick: w("完成", "完成", "Done"),
          } as const,
        ]
      : []),
    ...(r.text("next") ? [{ kind: "text", spans: [b(w("下次會議：", "下次会议：", "Next meeting: ")), t(r.text("next"))] } as const] : []),
  ];
}

function statement(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const name = r.text("name");
  const paragraphs = r
    .text("body")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const opening: Span[] =
    lang === "en"
      ? [t("I, "), blank(name), t(`${idText(lang, r.text("idNumber"))}, state the following:`)]
      : [t(w("聲明人", "声明人", "")), blank(name), t(`${idText(lang, r.text("idNumber"))}${w("茲聲明如下：", "现声明如下：", "")}`)];
  return [
    { kind: "title", text: r.text("title") || w("聲明書", "声明书", "Statement") },
    { kind: "text", spans: opening, indent: lang !== "en" },
    ...(paragraphs.length === 1
      ? [{ kind: "text", spans: plain(paragraphs[0] as string), indent: lang !== "en" } as const]
      : paragraphs.length
        ? [{ kind: "points", items: paragraphs.map(plain), mark: lang === "en" ? "number" : "han" } as const]
        : []),
    { kind: "text", spans: plain(w("以上所述均屬實情，特此聲明。", "以上所述均属实情，特此声明。", "This statement is true and complete to the best of my knowledge.")), indent: lang !== "en" },
    {
      kind: "sign",
      people: [
        {
          role: w("聲明人", "声明人", "Signed"),
          name,
          picture: "signature",
          details: [
            { label: W.idNo[lang], value: r.text("idNumber") },
            { label: w("聯絡方式", "联系方式", "Contact"), value: r.text("contact") },
          ],
        },
      ],
    },
    { kind: "date", text: r.date("date", "formal"), align: "right" },
  ];
}

function attorney(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const [principal, agent, reason] = [r.text("principal"), r.text("agent"), r.text("reason")];
  const matters = r.strings("matters");
  const [start, end] = [r.date("start"), r.date("end")];
  const opening: Span[] =
    lang === "en"
      ? [
          t("I, "),
          blank(principal),
          t(", authorise "),
          blank(agent),
          t(" to act for me in the matters listed below."),
          ...(reason ? [t(` ${ended(reason, lang)}`)] : []),
          t(" What my agent does within these matters is as valid as if I had done it myself."),
        ]
      : [
          t(w("委託人", "委托人", "")),
          blank(principal),
          t(reason ? `${reason}，` : ""),
          t(w("茲委託", "现委托", "")),
          blank(agent),
          t(w("為代理人，代為辦理下列事項。代理人於委託範圍內所為之行為，本人均予承認。", "作为代理人，代为办理下列事项。代理人在委托权限内所实施的行为，本人均予以承认。", "")),
        ];
  const period: Span[] = lang === "en" ? [...(start ? [t("from "), b(start), t(" ")] : []), ...(end ? [t(start ? "to " : "until "), b(end)] : [])] : [...(start ? [t("自 "), b(start), t(" 起")] : []), ...(end ? [t(start ? "，至 " : "至 "), b(end), t(" 止")] : [])];
  const who = (role: string, name: string, id: string, phone: string, picture?: "signature"): Signer & { details: { label: string; value: string }[] } => ({
    role,
    name,
    ...(picture ? { picture } : {}),
    details: [
      { label: W.idNo[lang], value: id },
      { label: W.phone[lang], value: phone },
    ],
  });
  return [
    { kind: "title", text: w("委託書", "委托书", "Power of attorney") },
    { kind: "text", spans: opening, indent: lang !== "en" },
    ...(matters.length ? [{ kind: "heading", text: w("委託事項", "委托事项", "Matters") } as const, { kind: "points", items: matters.map(plain), mark: lang === "en" ? "number" : "han" } as const] : []),
    ...(period.length ? [{ kind: "heading", text: w("委託期間", "委托期限", "Valid") } as const, { kind: "text", spans: [...period, t(lang === "en" ? "." : "。")].map((x, i) => (i === 0 && lang === "en" ? { ...x, text: x.text.charAt(0).toUpperCase() + x.text.slice(1) } : x)) } as const] : []),
    { kind: "sign", people: [who(w("委託人", "委托人", "Principal"), principal, r.text("principalId"), r.text("principalPhone"), "signature"), who(w("受託人", "受托人", "Agent"), agent, r.text("agentId"), r.text("agentPhone"))] },
    { kind: "date", text: r.date("date", "formal"), align: "right" },
  ];
}

function employment(r: Reader): Part[] {
  const { lang } = r;
  const w = (a: string, c: string, e: string): string => L(a, c, e)[lang];
  const [employee, department, position, company, purpose, salary] = ["employee", "department", "position", "company", "purpose", "salary"].map((k) => r.text(k)) as [string, string, string, string, string, string];
  const since = r.date("since");
  const body: Span[] =
    lang === "en"
      ? [
          t("This is to certify that "),
          blank(employee),
          t(`${idText(lang, r.text("idNumber"))} has been employed by ${company || "our company"} since `),
          blank(since),
          t(position || department ? " and currently works " : ""),
          ...(position ? [t("as "), fill(position), ...(department ? [t(" ")] : [])] : []),
          ...(department ? [t("in the "), fill(department), t(" department")] : []),
          t("."),
          ...(salary ? [t(" The current salary is "), b(salary), t(".")] : []),
        ]
      : [
          t(w("茲證明", "兹证明", "")),
          blank(employee),
          t(`${idText(lang, r.text("idNumber"))}${w("自", "自", "")}`),
          blank(since),
          t(w("起任職於本公司", "起在我单位工作", "")),
          ...(department || position ? [t(w("，現任", "，现任", "")), fill([department, position].filter(Boolean).join(" "))] : []),
          t(w("，目前仍在職。", "，目前仍在职。", "")),
          ...(salary ? [t(w("現行薪資為", "目前收入为", "")), fill(salary), t("。")] : []),
        ];
  const why: Span[] = purpose
    ? lang === "en"
      ? [t("This certificate is issued at the employee's request for "), b(purpose.replace(/^for /i, "")), t(".")]
      : [t(w("本證明書係應當事人申請開立，供", "本证明应本人申请开具，仅供", "")), b(purpose), t(w("使用。", "使用。", ""))]
    : [];
  const lines = [r.text("companyId") ? `${w("統一編號：", "统一社会信用代码：", "Registration no. ")}${r.text("companyId")}` : "", r.text("address") ? `${w("地址：", "地址：", "")}${r.text("address")}` : "", r.text("contact") ? `${w("聯絡人：", "联系人：", "Contact: ")}${r.text("contact")}` : ""].filter(Boolean);
  return [
    { kind: "title", text: w("在職證明書", "在职证明", "Certificate of employment"), sub: r.text("number") },
    ...(lang === "en" ? [{ kind: "text", spans: [b("To whom it may concern")] } as const] : []),
    { kind: "text", spans: body, indent: lang !== "en" },
    ...(why.length ? [{ kind: "text", spans: why, indent: lang !== "en" } as const] : []),
    ...(lang === "en" ? [] : [{ kind: "text", spans: plain(w("特此證明。", "特此证明。", "")), indent: true } as const]),
    { kind: "issuer", name: company, date: r.date("date", "formal") },
    ...(lines.length ? [{ kind: "foot", lines } as const] : []),
  ];
}

const COMPOSE: Readonly<Record<DocumentId, (r: Reader) => Part[]>> = {
  "doc-leave-request": leave,
  "doc-handover": handover,
  "doc-iou": iou,
  "doc-receipt": receipt,
  "doc-minutes": minutes,
  "doc-statement": statement,
  "doc-power-of-attorney": attorney,
  "doc-employment": employment,
};

export function composeDocument(id: DocumentId, r: Reader): Part[] {
  const make = COMPOSE[id];
  if (!make) throw new RangeError(`@freedomscan/studio: unknown document ${id}`);
  return make(r);
}
