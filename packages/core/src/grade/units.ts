/**
 * Units of measurement on school worksheets, in the spellings used in Taiwan, Hong Kong, mainland
 * China and in English-speaking and European schools.
 */
import { mul, rat, type Rat } from "./rational.ts";

/** Powers of length, mass, time, money and angle: area is length², speed is length · time⁻¹. */
export type Dim = readonly [number, number, number, number, number];
export const NO_DIM: Dim = [0, 0, 0, 0, 0];

export interface Unit {
  /** Canonical short name ("cm"). */
  id: string;
  dim: Dim;
  /** How many base units (mm, mg, s, 分, arc second) one of it is. */
  factor: Rat;
  /** The letter is also a common name for an unknown ("3m = 12"). */
  letter?: boolean;
}

export const dimEq = (a: Dim, b: Dim): boolean => a.every((v, i) => v === b[i]);
export const dimAdd = (a: Dim, b: Dim): Dim => a.map((v, i) => v + b[i]!) as unknown as Dim;
export const dimSub = (a: Dim, b: Dim): Dim => a.map((v, i) => v - b[i]!) as unknown as Dim;
export const hasDim = (d: Dim): boolean => d.some((v) => v !== 0);

const L: Dim = [1, 0, 0, 0, 0];
const A: Dim = [2, 0, 0, 0, 0];
const V: Dim = [3, 0, 0, 0, 0];
const M: Dim = [0, 1, 0, 0, 0];
const T: Dim = [0, 0, 1, 0, 0];
const C: Dim = [0, 0, 0, 1, 0];
const G: Dim = [0, 0, 0, 0, 1];

const TABLE = new Map<string, Unit>();
/** Names that only count when the text around them is about the same thing (分: minute or money). */
const AMBIGUOUS = new Map<string, Unit[]>();

function def(id: string, dim: Dim, factor: Rat, names: string[], letter = false): Unit {
  const u: Unit = letter ? { id, dim, factor, letter } : { id, dim, factor };
  for (const n of [id, ...names]) if (!TABLE.has(n)) TABLE.set(n, u);
  return u;
}

const int = (n: number): Rat => rat(BigInt(n));
/** Length in mm. An inch is exactly 25.4 mm. */
const IN = rat(254n, 10n);

def("mm", L, int(1), ["毫米", "公釐", "公厘", "ミリメートル", "ミリ", "밀리미터"]);
def("cm", L, int(10), ["厘米", "公分", "釐米", "センチメートル", "センチ", "センチ", "센티미터"]);
def("dm", L, int(100), ["分米", "公寸"]);
def("m", L, int(1000), ["米", "公尺", "メートル", "미터"], true);
def("km", L, int(1_000_000), ["千米", "公里", "キロメートル", "킬로미터"]);
def("in", L, IN, ["inch", "inches", "英寸", "英吋"]);
def("ft", L, mul(IN, int(12)), ["foot", "feet", "英尺", "英呎"]);
def("yd", L, mul(IN, int(36)), ["yard", "yards"]);
def("mi", L, mul(IN, int(63360)), ["mile", "miles", "英里", "英哩"]);

const sq = (r: Rat): Rat => mul(r, r);
const cu = (r: Rat): Rat => mul(r, mul(r, r));
def("mm²", A, int(1), ["mm2", "平方毫米", "平方公釐"]);
def("cm²", A, sq(int(10)), ["cm2", "平方厘米", "平方公分", "平方釐米"]);
def("dm²", A, sq(int(100)), ["dm2", "平方分米", "平方公寸"]);
def("m²", A, sq(int(1000)), ["m2", "平方米", "平方公尺", "㎡"]);
def("km²", A, sq(int(1_000_000)), ["km2", "平方千米", "平方公里"]);
def("ha", A, sq(int(100_000)), ["公頃", "公顷", "ヘクタール", "hectare", "hectares"]);
def("公畝", A, sq(int(10_000)), ["公亩"]);

def("mL", V, cu(int(10)), ["ml", "ML", "毫升", "cc", "cm³", "cm3", "立方厘米", "立方公分", "ミリリットル", "밀리리터"]);
def("cL", V, rat(10_000n), ["cl"]);
def("dL", V, rat(100_000n), ["dl", "分升", "公合", "デシリットル"]);
def("L", V, cu(int(100)), ["l", "升", "公升", "dm³", "dm3", "立方分米", "立方公寸", "リットル", "리터", "liter", "liters", "litre", "litres"], true);
def("m³", V, cu(int(1000)), ["m3", "立方米", "立方公尺", "公秉"]);
def("mm³", V, int(1), ["mm3", "立方毫米", "立方公釐"]);

def("mg", M, int(1), ["毫克", "公絲"]);
def("g", M, int(1000), ["克", "公克", "グラム", "그램", "gram", "grams"], true);
def("kg", M, int(1_000_000), ["KG", "Kg", "公斤", "千克", "キログラム", "킬로그램"]);
def("t", M, rat(1_000_000_000n), ["噸", "吨", "公噸", "公吨", "トン", "톤"], true);
/** A pound is exactly 453.592 37 g. */
const LB = rat(45_359_237n, 100n);
def("lb", M, LB, ["lbs", "pound", "pounds", "磅"]);
def("oz", M, rat(LB.n, LB.d * 16n), ["ounce", "ounces", "盎司"]);

def("s", T, int(1), ["sec", "秒", "秒鐘", "秒钟", "초", "second", "seconds"], true);
def("min", T, int(60), ["mins", "分鐘", "分钟", "分間", "분", "minute", "minutes"]);
def("h", T, int(3600), ["hr", "hrs", "小時", "小时", "時", "时", "時間", "시간", "hour", "hours"], true);
def("日", T, int(86_400), ["天", "day", "days", "일"]);
def("週", T, int(604_800), ["周", "星期", "week", "weeks", "週間", "주"]);

const FEN = int(1);
def("元", C, int(100), ["圓", "圆", "塊", "块"]);
def("角", C, int(10), ["毛"]);
AMBIGUOUS.set("分", [
  { id: "分", dim: C, factor: FEN },
  { id: "分", dim: T, factor: int(60) },
  { id: "′", dim: G, factor: int(60) },
]);

def("°", G, int(3600), ["度"]);
def("″", G, int(1), []);
def("′", G, int(60), []);

/** 年 and 月 have no fixed number of days, so they form their own scale: "2年 = 24月". */
const Y: Dim = [0, 0, 7, 0, 0];
def("年", Y, int(12), ["year", "years"]);
def("月", Y, int(1), ["個月", "个月", "month", "months", "か月"]);

/** Longest first, so that 平方公分 is not read as 公分. */
const CJK_NAMES = [...TABLE.keys(), ...AMBIGUOUS.keys()].filter((n) => n.charCodeAt(0) >= 0x2e80).sort((a, b) => b.length - a.length);

/** A Latin unit word: "cm", "KG", "ml". Case matters only where it changes the meaning. */
export function latinUnit(word: string): Unit | undefined {
  return TABLE.get(word) ?? (word.length > 1 ? TABLE.get(word.toLowerCase()) : undefined);
}

/** The CJK unit that starts at `i`, with the candidates when the name has several meanings. */
export function cjkUnitAt(text: string, i: number): { units: Unit[]; length: number } | null {
  for (const n of CJK_NAMES) {
    if (!text.startsWith(n, i)) continue;
    const many = AMBIGUOUS.get(n);
    return { units: many ?? [TABLE.get(n)!], length: n.length };
  }
  return null;
}
