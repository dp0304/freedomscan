import * as i18n from "@freedomscan/i18n";
import { LOCALES, type DefaultFolderKey, type DocumentType, type Locale, type PermissionLevel } from "@freedomscan/schema";
import { isNotImplemented, noteFallback } from "./adapt.ts";

/**
 * Domain-term labels from @freedomscan/i18n (shared catalog). While it is a stub, folder names fall
 * back to the design doc's §7.3 names in en / zh-Hant / zh-Hans (other locales → en).
 */
export interface I18nLib {
  folderLabel(key: DefaultFolderKey, locale: Locale): string;
  docTypeLabel(type: DocumentType, locale: Locale): string;
  permissionLabel(level: PermissionLevel, locale: Locale): string;
  negotiateLocale(requested: readonly string[] | string | undefined, available?: readonly Locale[]): Locale;
}

type Three = { en: string; "zh-Hant": string; "zh-Hans": string };

const FOLDERS: Record<DefaultFolderKey, Three> = {
  inbox: { en: "Inbox", "zh-Hant": "收件匣", "zh-Hans": "收件箱" },
  archive: { en: "Archive", "zh-Hant": "封存", "zh-Hans": "归档" },
  study: { en: "Study", "zh-Hant": "學習", "zh-Hans": "学习" },
  handouts: { en: "Handouts", "zh-Hant": "講義", "zh-Hans": "讲义" },
  notes: { en: "Notes", "zh-Hant": "筆記", "zh-Hans": "笔记" },
  mistakes: { en: "Mistake book", "zh-Hant": "錯題本", "zh-Hans": "错题本" },
  work: { en: "Work", "zh-Hant": "工作", "zh-Hans": "工作" },
  work_contracts: { en: "Contracts", "zh-Hant": "合約", "zh-Hans": "合同" },
  work_invoices: { en: "Invoices", "zh-Hant": "發票", "zh-Hans": "发票" },
  work_expense_receipts: { en: "Expense receipts", "zh-Hant": "報帳收據", "zh-Hans": "报销收据" },
  ids: { en: "IDs", "zh-Hant": "證件", "zh-Hans": "证件" },
  finance: { en: "Finance", "zh-Hant": "財務", "zh-Hans": "财务" },
  finance_receipts: { en: "Receipts", "zh-Hant": "收據", "zh-Hans": "收据" },
  finance_bills: { en: "Bills", "zh-Hant": "帳單", "zh-Hans": "账单" },
  finance_bank_statements: { en: "Bank statements", "zh-Hant": "銀行對帳單", "zh-Hans": "银行对账单" },
  tax: { en: "Tax", "zh-Hant": "稅務", "zh-Hans": "税务" },
  tax_year: { en: "Tax year", "zh-Hant": "年度", "zh-Hans": "年度" },
  home: { en: "Home", "zh-Hant": "住家", "zh-Hans": "住房" },
  insurance: { en: "Insurance", "zh-Hant": "保險", "zh-Hans": "保险" },
  medical: { en: "Medical", "zh-Hant": "醫療", "zh-Hans": "医疗" },
  vehicles: { en: "Vehicles", "zh-Hant": "車輛", "zh-Hans": "车辆" },
  warranties: { en: "Warranties & manuals", "zh-Hant": "保固與說明書", "zh-Hans": "保修与说明书" },
  family_shared: { en: "Family (shared)", "zh-Hant": "家庭（共用）", "zh-Hans": "家庭（共享）" },
  family_artwork: { en: "Kids' artwork", "zh-Hant": "小孩作品", "zh-Hans": "孩子作品" },
  id_photos: { en: "ID photos", "zh-Hant": "證件照", "zh-Hans": "证件照" },
  packets: { en: "Packets", "zh-Hant": "送件包", "zh-Hans": "材料包" },
  applicants: { en: "Applicants", "zh-Hant": "申請人", "zh-Hans": "申请人" },
};

const PERMISSIONS: Record<PermissionLevel, Three> = {
  hidden: { en: "Hidden", "zh-Hant": "看不到", "zh-Hans": "看不到" },
  titles: { en: "Titles only", "zh-Hant": "只能找標題", "zh-Hans": "只能找标题" },
  read: { en: "Read", "zh-Hant": "可讀全文", "zh-Hans": "可读全文" },
  propose: { en: "Read + propose changes", "zh-Hant": "可讀＋提出修改", "zh-Hans": "可读＋提出修改" },
  write: { en: "Read + write", "zh-Hant": "可讀＋直接寫", "zh-Hans": "可读＋直接写" },
};

function pick(t: Three, locale: Locale): string {
  return locale === "zh-Hant" || locale === "zh-Hans" ? t[locale] : t.en;
}

const humanize = (s: string) => s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

export function negotiateLocaleFallback(requested: readonly string[] | string | undefined, available: readonly Locale[] = LOCALES): Locale {
  const list =
    typeof requested === "string"
      ? requested
          .split(",")
          .map((p) => p.split(";")[0]!.trim())
          .filter(Boolean)
      : [...(requested ?? [])];
  for (const raw of list) {
    const tag = raw.toLowerCase();
    if (tag.startsWith("zh")) {
      const hant = /hant|tw|hk|mo/.test(tag);
      const want: Locale = hant ? "zh-Hant" : "zh-Hans";
      if (available.includes(want)) return want;
      continue;
    }
    const base = tag.split("-")[0]!;
    const hit = available.find((l) => l.toLowerCase() === tag || l.toLowerCase() === base);
    if (hit) return hit;
  }
  return available.includes("en") ? "en" : available[0]!;
}

export function createI18nLib(): I18nLib {
  return {
    folderLabel(key, locale) {
      try {
        return i18n.folderLabel(key, locale);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("i18n.folderLabel");
        return pick(FOLDERS[key], locale);
      }
    },
    docTypeLabel(type, locale) {
      try {
        return i18n.docTypeLabel(type, locale);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("i18n.docTypeLabel");
        return humanize(type);
      }
    },
    permissionLabel(level, locale) {
      try {
        const t = i18n.createTranslator(locale);
        const key = `permission.${level}`;
        if (t.has(key)) return t.t(key);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("i18n.createTranslator");
      }
      return pick(PERMISSIONS[level], locale);
    },
    negotiateLocale(requested, available) {
      try {
        return i18n.negotiateLocale(requested, available);
      } catch (err) {
        if (!isNotImplemented(err)) throw err;
        noteFallback("i18n.negotiateLocale");
        return negotiateLocaleFallback(requested, available);
      }
    },
  };
}
