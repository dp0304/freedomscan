/** Résumé data put in order: which sections there are, what they are called, how dates are written. No drawing. */
import { MONTHS_EN, two } from "../kit/date.ts";
import { L } from "../registry/slots.ts";
import type { Lang, LocalText, ResumeData, ResumeEntry, ResumeSectionId } from "../types.ts";

type Skill = NonNullable<ResumeData["skills"]>[number];
type Language = NonNullable<ResumeData["languages"]>[number];
type Dated = NonNullable<ResumeData["awards"]>[number];

export interface Section {
  id: ResumeSectionId;
  title: string;
  text?: string;
  entries?: readonly ResumeEntry[];
  papers?: readonly ResumeEntry[];
  skills?: readonly Skill[];
  languages?: readonly Language[];
  dated?: readonly Dated[];
}

export const TITLES: Readonly<Record<Exclude<ResumeSectionId, "sections">, LocalText>> = {
  summary: L("自我介紹", "自我评价", "Profile"),
  experience: L("工作經歷", "工作经历", "Experience"),
  education: L("學歷", "教育背景", "Education"),
  projects: L("專案經歷", "项目经历", "Projects"),
  publications: L("論文著作", "论文著作", "Publications"),
  skills: L("專業技能", "专业技能", "Skills"),
  languages: L("語言能力", "语言能力", "Languages"),
  awards: L("獲獎", "获奖", "Awards"),
  certificates: L("證照", "证书", "Certificates"),
  interests: L("興趣", "兴趣爱好", "Interests"),
};
export const PERSONAL = L("個人資料", "个人信息", "Personal details");
export const CONTACT = L("聯絡方式", "联系方式", "Contact");

export const DEFAULT_ORDER: readonly ResumeSectionId[] = ["summary", "experience", "projects", "education", "publications", "skills", "languages", "awards", "certificates", "sections", "interests"];

const clean = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const some = <T>(list: readonly T[] | undefined, keep: (v: T) => boolean): T[] => (Array.isArray(list) ? list.filter((v) => v && keep(v)) : []);
const entries = (list: readonly ResumeEntry[] | undefined): ResumeEntry[] => some(list, (e) => Boolean(clean(e.title) || clean(e.org) || clean(e.text) || e.points?.some((p) => clean(p))));

/** Every section with something in it, in the wanted order. */
export function sectionsOf(data: ResumeData, lang: Lang, order: readonly ResumeSectionId[], names: Partial<Record<ResumeSectionId, LocalText>> = {}): Section[] {
  const wanted = [...new Set([...(data.order ?? order), ...DEFAULT_ORDER])];
  const title = (id: Exclude<ResumeSectionId, "sections">): string => (names[id] ?? TITLES[id])[lang];
  return wanted.flatMap((id): Section[] => {
    switch (id) {
      case "summary":
      case "interests": {
        const text = clean(data[id]);
        return text ? [{ id, title: title(id), text }] : [];
      }
      case "experience":
      case "education":
      case "projects": {
        const list = entries(data[id]);
        return list.length ? [{ id, title: title(id), entries: list }] : [];
      }
      case "publications": {
        const list = entries(data.publications);
        return list.length ? [{ id, title: title(id), papers: list }] : [];
      }
      case "skills": {
        const list = some(data.skills, (s) => Boolean(clean(s.name)));
        return list.length ? [{ id, title: title(id), skills: list }] : [];
      }
      case "languages": {
        const list = some(data.languages, (s) => Boolean(clean(s.name)));
        return list.length ? [{ id, title: title(id), languages: list }] : [];
      }
      case "awards":
      case "certificates": {
        const list = some(data[id], (s) => Boolean(clean(s.title)));
        return list.length ? [{ id, title: title(id), dated: list }] : [];
      }
      case "sections":
        return some(data.sections, (s) => Boolean(clean(s.title) || clean(s.text) || s.entries?.length)).map((s): Section => ({ id, title: clean(s.title), ...(clean(s.text) ? { text: clean(s.text) } : {}), ...(entries(s.entries).length ? { entries: entries(s.entries) } : {}) }));
      default:
        return [];
    }
  });
}

/** "2021-07" → 2021.07 / Jul 2021; anything else is left alone. */
export function monthText(value: string | undefined, lang: Lang): string {
  const s = clean(value);
  const m = /^(\d{4})\s*[-./年]\s*(\d{1,2})(?:\s*月)?(?:[-./]\d{1,2})?$/.exec(s);
  if (!m) return s;
  const month = Number(m[2]);
  if (month < 1 || month > 12) return s;
  return lang === "en" ? `${(MONTHS_EN[month - 1] as string).slice(0, 3)} ${m[1]}` : `${m[1]}.${two(month)}`;
}

const NOW = /^(now|present|today|至今|現在|现在|目前)$/i;
export function period(e: Pick<ResumeEntry, "from" | "to">, lang: Lang): string {
  const from = monthText(e.from, lang);
  const raw = clean(e.to);
  if (!from) return monthText(raw, lang);
  const to = !raw || NOW.test(raw) ? (lang === "en" ? "present" : "至今") : monthText(raw, lang);
  return to === from ? from : `${from} – ${to}`;
}

export interface ContactLine {
  icon: "phone" | "mail" | "pin" | "link" | "person";
  label: string;
  value: string;
}
export function contactOf(data: ResumeData, lang: Lang): ContactLine[] {
  const w = (a: string, b: string, c: string): string => L(a, b, c)[lang];
  return [
    { icon: "phone" as const, label: w("電話", "电话", "Phone"), value: clean(data.phone) },
    { icon: "mail" as const, label: w("電子郵件", "邮箱", "E-mail"), value: clean(data.email) },
    { icon: "pin" as const, label: w("居住地", "所在城市", "City"), value: clean(data.city) },
    { icon: "link" as const, label: w("網站", "网站", "Web"), value: clean(data.website).replace(/^https?:\/\//, "").replace(/\/$/, "") },
  ].filter((c) => c.value);
}
export const factsOf = (data: ResumeData): { label: string; value: string }[] => some(data.facts, (f) => Boolean(clean(f.value))).map((f) => ({ label: clean(f.label), value: clean(f.value) }));
export const level = (v: number | undefined): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(5, Math.max(1, Math.round(v))) : null);
export { clean };
