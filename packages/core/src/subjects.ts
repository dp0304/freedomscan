/** School subjects (exam papers, mistakes, notes — §8.6) with localized display names. */
import type { Locale } from "@freedomscan/schema";
import { OWN_LANGUAGE, SCHOOL } from "./scripts/words.ts";
import { bareText } from "./scripts/letters.ts";
import { fold1to1 } from "./util/text.ts";

export interface Subject {
  id: string;
  /** Matched against accent-folded, lower-cased text. */
  re: RegExp;
  names: Record<Locale, string>;
}

const n = (en: string, zhHant: string, zhHans: string, ja: string, ko: string, es: string, pt: string, fr: string, de: string, it: string): Record<Locale, string> => ({
  en, "zh-Hant": zhHant, "zh-Hans": zhHans, ja, ko, es, pt, fr, de, it,
});

/** Specific subjects come before general ones (physics before science). */
export const SUBJECTS: Subject[] = [
  { id: "math", re: /\bmath(?:s|ematics)?\b|\balgebra\b|\bgeometry\b|\bcalculus\b|\btrigonometry\b|數學|数学|算數|算数|수학|\bmatematicas?\b|mathematiques|mathematik|\bmatematica\b/, names: n("Math", "數學", "数学", "数学", "수학", "Matemáticas", "Matemática", "Mathématiques", "Mathematik", "Matematica") },
  { id: "physics", re: /\bphysics\b|物理|물리|\bfisica\b|physique|\bphysik\b/, names: n("Physics", "物理", "物理", "物理", "물리", "Física", "Física", "Physique", "Physik", "Fisica") },
  { id: "chemistry", re: /\bchemistry\b|化學|化学|화학|\bquimica\b|\bchimie\b|\bchemie\b|\bchimica\b/, names: n("Chemistry", "化學", "化学", "化学", "화학", "Química", "Química", "Chimie", "Chemie", "Chimica") },
  { id: "biology", re: /\bbiology\b|生物|생물|\bbiologia\b|\bbiologie\b/, names: n("Biology", "生物", "生物", "生物", "생물", "Biología", "Biologia", "Biologie", "Biologie", "Biologia") },
  { id: "science", re: /\bscience\b|自然科學|自然科学|科學|科学|理科|과학|\bciencias?\b|\bsciences?\b|naturwissenschaft|\bscienze\b/, names: n("Science", "自然", "科学", "理科", "과학", "Ciencias", "Ciências", "Sciences", "Naturwissenschaften", "Scienze") },
  { id: "english", re: /\benglish\b|英語|英语|英文|영어|\bingles\b|\banglais\b|\benglisch\b|\binglese\b/, names: n("English", "英文", "英语", "英語", "영어", "Inglés", "Inglês", "Anglais", "Englisch", "Inglese") },
  { id: "japanese", re: /\bjapanese\b|日本語|일본어|\bjapones\b|\bjaponais\b|japanisch|giapponese/, names: n("Japanese", "日文", "日语", "国語", "일본어", "Japonés", "Japonês", "Japonais", "Japanisch", "Giapponese") },
  { id: "chinese", re: /\bchinese\b|國語|國文|语文|語文|中文|华文|華文|중국어|\bchino\b|\bchines\b|\bchinois\b|chinesisch|\bcinese\b/, names: n("Chinese", "國語", "语文", "中国語", "중국어", "Chino", "Chinês", "Chinois", "Chinesisch", "Cinese") },
  { id: "korean", re: /\bkorean\b|韓語|韩语|韓国語|국어|\bcoreano\b|\bcoreen\b|koreanisch/, names: n("Korean", "韓語", "韩语", "韓国語", "국어", "Coreano", "Coreano", "Coréen", "Koreanisch", "Coreano") },
  { id: "history", re: /\bhistory\b|歷史|历史|歴史|日本史|世界史|역사|\bhistoria\b|\bhistoire\b|geschichte|\bstoria\b/, names: n("History", "歷史", "历史", "歴史", "역사", "Historia", "História", "Histoire", "Geschichte", "Storia") },
  { id: "geography", re: /\bgeography\b|地理|지리|geografia|geographie|erdkunde/, names: n("Geography", "地理", "地理", "地理", "지리", "Geografía", "Geografia", "Géographie", "Geographie", "Geografia") },
  { id: "social", re: /social studies|社會|社会|公民|사회|ciencias sociales|estudos sociais|sciences sociales|sozialkunde|educazione civica/, names: n("Social Studies", "社會", "社会", "社会", "사회", "Ciencias Sociales", "Estudos Sociais", "Sciences sociales", "Sozialkunde", "Educazione civica") },
  { id: "computer", re: /computer science|\bprogramming\b|\bcoding\b|資訊|信息技术|情報|정보|informatica|informatique|informatik/, names: n("Computer Science", "資訊", "信息技术", "情報", "정보", "Informática", "Informática", "Informatique", "Informatik", "Informatica") },
  { id: "music", re: /\bmusic\b|音樂|音乐|音楽|음악|\bmusica\b|musique|\bmusik\b/, names: n("Music", "音樂", "音乐", "音楽", "음악", "Música", "Música", "Musique", "Musik", "Musica") },
];

/** First subject whose pattern occurs in `folded`; "国語" means Japanese when kana are present. */
export function matchSubject(folded: string): { subject: Subject; index: number; length: number } | null {
  if (/国語/.test(folded) && /[\u3040-\u30ff]/.test(folded)) {
    const i = folded.indexOf("国語");
    return { subject: SUBJECTS.find((s) => s.id === "japanese")!, index: i, length: 2 };
  }
  let best: { subject: Subject; index: number; length: number } | null = null;
  for (const s of SUBJECTS) {
    const m = s.re.exec(folded);
    if (m && (!best || m.index < best.index)) best = { subject: s, index: m.index, length: m[0].length };
  }
  const bare = best ? null : bareText(fold1to1(folded));
  if (bare) for (const s of SUBJECTS) {
    const at = SCHOOL[s.id]?.at(bare);
    if (at && (!best || at.start < best.index)) best = { subject: s, index: at.start, length: at.end - at.start };
  }
  return best;
}

/** "Контрольная работа по русскому языку": the language of the country is no subject of the list, and is called as people there call it. */
export function ownLanguage(folded: string): { name: string; index: number; length: number } | null {
  const bare = bareText(folded);
  if (!bare) return null;
  for (const [name, w] of OWN_LANGUAGE) {
    const at = w.at(bare);
    if (at) return { name, index: at.start, length: at.end - at.start };
  }
  return null;
}

export function subjectName(id: string, locale: Locale = "en"): string | undefined {
  return SUBJECTS.find((s) => s.id === id)?.names[locale];
}

/** Reverse lookup: a display name or keyword → subject id. */
export function subjectId(name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const s of SUBJECTS) if (Object.values(s.names).some((v) => v.toLowerCase() === lower)) return s.id;
  return matchSubject(lower)?.subject.id;
}
