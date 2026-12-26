/**
 * Chinese lunar dates 2020–2050 from a table. `Intl` has a Chinese calendar too, but its new moons
 * are approximate: in 2027 it puts New Year on 7 February instead of the 6th (new moon at 23:56).
 */

/** Per year from 2020: bits 15…4 = months 1…12 have 30 days, bits 3…0 = leap month, bit 16 = the leap month has 30 days. */
const YEARS = [
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, 0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, 0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0,
  0x0aa50, 0x1b255, 0x06d20, 0x0ada0, 0x14b63,
] as const;
const FIRST = 2020;
/** New Year's Day of 2020. */
const EPOCH = Date.UTC(2020, 0, 25);

const STEMS = "甲乙丙丁戊己庚辛壬癸";
const BRANCHES = "子丑寅卯辰巳午未申酉戌亥";
const MONTHS = ["正", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "臘"];
const DAYS = ["初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十", "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十", "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"];
const ANIMALS = { hant: "鼠牛虎兔龍蛇馬羊猴雞狗豬", hans: "鼠牛虎兔龙蛇马羊猴鸡狗猪" };

export interface LunarDate {
  /** Year the New Year of which has passed. */
  year: number;
  /** 1–12 */
  month: number;
  leap: boolean;
  day: number;
}

export function lunarOf(year: number, month: number, day: number): LunarDate | null {
  let left = Math.round((Date.UTC(year, month - 1, day) - EPOCH) / 86_400_000);
  if (left < 0) return null;
  for (let i = 0; i < YEARS.length; i++) {
    const info = YEARS[i] as number;
    const leap = info & 0xf;
    for (let m = 1; m <= 12; m++) {
      const days = info & (0x10000 >> m) ? 30 : 29;
      if (left < days) return { year: FIRST + i, month: m, leap: false, day: left + 1 };
      left -= days;
      if (m === leap) {
        const extra = info & 0x10000 ? 30 : 29;
        if (left < extra) return { year: FIRST + i, month: m, leap: true, day: left + 1 };
        left -= extra;
      }
    }
  }
  return null;
}

/** 丙午年 · 十一月十四 */
export function lunarText(d: LunarDate, hans: boolean): { year: string; day: string; animal: string } {
  const n = (((d.year - 4) % 60) + 60) % 60;
  const month = MONTHS[d.month - 1] as string;
  return {
    year: `${STEMS[n % 10]}${BRANCHES[n % 12]}年`,
    day: `${d.leap ? (hans ? "闰" : "閏") : ""}${hans && d.month === 12 ? "腊" : month}月${DAYS[d.day - 1]}`,
    animal: (hans ? ANIMALS.hans : ANIMALS.hant)[n % 12] as string,
  };
}
