/** Résumé templates. All of them take the same `ResumeData`; the drawings are in `../resume/`. */
import type { Lang, LocalText, ResumeData, ResumeId, Slot, TemplateInfo } from "../types.ts";
import { DESIGNER, GRADUATE, RESEARCHER } from "./people.ts";
import { L, slot } from "./slots.ts";

const period = [
  slot("from", "text", L("開始", "开始", "From"), { hint: L("2021-07", "2021-07", "2021-07") }),
  slot("to", "text", L("結束", "结束", "To"), { hint: L("空白代表至今", "留空表示至今", "Empty: until now") }),
] as const;

const entry = (title: LocalText, org: LocalText): readonly Slot[] => [
  slot("title", "text", title, { required: true, max: 24 }),
  slot("org", "text", org, { max: 24 }),
  slot("place", "text", L("地點", "地点", "Place"), { max: 12 }),
  ...period,
  slot("text", "lines", L("說明", "说明", "Description"), { max: 80 }),
  slot("points", "list", L("重點", "要点", "Highlights"), { hint: L("一行一項，寫出成果與數字", "一行一项，写出成果与数字", "One result per line, with numbers") }),
];

const dated = (title: LocalText, org: LocalText): readonly Slot[] => [
  slot("title", "text", title, { required: true, max: 28 }),
  slot("org", "text", org, { max: 20 }),
  slot("date", "text", L("時間", "时间", "Date"), { max: 12 }),
];

export const RESUME_SLOTS: readonly Slot[] = [
  slot("name", "text", L("姓名", "姓名", "Name"), { required: true, max: 12 }),
  slot("headline", "text", L("應徵職位", "求职意向", "Job title"), { max: 20 }),
  slot("photo", "photo", L("照片", "照片", "Photo")),
  slot("phone", "text", L("電話", "电话", "Phone"), { max: 20 }),
  slot("email", "text", L("電子郵件", "邮箱", "E-mail"), { max: 36 }),
  slot("city", "text", L("居住地", "所在城市", "City"), { max: 16 }),
  slot("website", "text", L("網站或作品集", "网站或作品集", "Website"), { max: 40 }),
  slot("facts", "list", L("其他資料", "其他信息", "More details"), {
    fields: [slot("label", "text", L("名稱", "名称", "Label"), { max: 6 }), slot("value", "text", L("內容", "内容", "Value"), { max: 16 })],
  }),
  slot("summary", "lines", L("自我介紹", "自我评价", "Profile"), { max: 160 }),
  slot("experience", "list", L("工作經歷", "工作经历", "Experience"), { fields: entry(L("職稱", "职位", "Job title"), L("公司", "公司", "Company")) }),
  slot("education", "list", L("學歷", "教育背景", "Education"), { fields: entry(L("學位與科系", "学历与专业", "Degree"), L("學校", "学校", "School")) }),
  slot("projects", "list", L("專案經歷", "项目经历", "Projects"), { fields: entry(L("專案名稱", "项目名称", "Project"), L("角色", "角色", "Role")) }),
  slot("publications", "list", L("論文著作", "论文著作", "Publications"), { fields: entry(L("篇名", "题目", "Title"), L("期刊", "期刊", "Journal")) }),
  slot("skills", "list", L("專業技能", "专业技能", "Skills"), {
    fields: [
      slot("name", "text", L("技能", "技能", "Skill"), { required: true, max: 12 }),
      slot("level", "number", L("程度（1–5）", "程度（1–5）", "Level (1–5)")),
      slot("items", "text", L("細項", "细项", "Details"), { max: 40 }),
    ],
  }),
  slot("languages", "list", L("語言能力", "语言能力", "Languages"), {
    fields: [slot("name", "text", L("語言", "语言", "Language"), { required: true, max: 10 }), slot("level", "text", L("程度", "程度", "Level"), { max: 16 })],
  }),
  slot("awards", "list", L("獲獎", "获奖", "Awards"), { fields: dated(L("獎項", "奖项", "Award"), L("頒發單位", "颁发单位", "Given by")) }),
  slot("certificates", "list", L("證照", "证书", "Certificates"), { fields: dated(L("證照名稱", "证书名称", "Certificate"), L("發證單位", "发证单位", "Issued by")) }),
  slot("interests", "text", L("興趣", "兴趣爱好", "Interests"), { max: 40 }),
  slot("sections", "list", L("自訂區塊", "自定义模块", "Your own sections"), {
    fields: [slot("title", "text", L("標題", "标题", "Heading"), { required: true, max: 12 }), slot("text", "lines", L("內容", "内容", "Text")), slot("entries", "list", L("項目", "条目", "Entries"), { fields: entry(L("標題", "标题", "Title"), L("單位", "单位", "Organisation")) })],
  }),
];

const resume = (id: ResumeId, name: LocalText, people: Record<Lang, ResumeData>): TemplateInfo => ({
  id,
  group: "resume",
  name,
  aspect: 210 / 297,
  slots: RESUME_SLOTS,
  sample: (lang) => structuredCopy(people[lang]) as unknown as Record<string, unknown>,
});

/** The sample is meant to be edited, so hand out a copy. */
function structuredCopy<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Without the small sections at the end: this design needs more height, and a sample should fill one page. */
const short = (people: Record<Lang, ResumeData>): Record<Lang, ResumeData> => {
  const cut = ({ certificates: _c, interests: _i, ...rest }: ResumeData): ResumeData => rest;
  return { "zh-Hant": cut(people["zh-Hant"]), "zh-Hans": cut(people["zh-Hans"]), en: cut(people.en) };
};

export const RESUME_TEMPLATES: readonly TemplateInfo[] = [
  resume("resume-classic", L("經典", "经典", "Classic"), DESIGNER),
  resume("resume-two-column", L("雙欄", "双栏", "Two columns"), DESIGNER),
  resume("resume-timeline", L("時間軸", "时间轴", "Timeline"), short(DESIGNER)),
  resume("resume-minimal", L("極簡", "极简", "Minimal"), DESIGNER),
  resume("resume-academic", L("學術", "学术", "Academic"), RESEARCHER),
  resume("resume-graduate", L("應屆畢業生", "应届毕业生", "Graduate"), GRADUATE),
  resume("resume-creative", L("創意", "创意", "Creative"), DESIGNER),
  resume("resume-europass", L("歐洲格式", "欧洲格式", "European format"), GRADUATE),
];
