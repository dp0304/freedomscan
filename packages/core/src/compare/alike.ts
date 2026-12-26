/**
 * Words a reader takes for each other: 0 and O, 1 and l, 未 and 末. Characters of one row look nearly the same in print
 * (keys as in `tokens.ts`: small letters, simplified).
 */
const ROWS = [
  "0oqd〇口囗ロ", "1li|!i丨丿", "5s", "8b", "2z", "6bg", "9gq", "4a", "7t",
  "-一ー—", "二ニ", "三彡", "人入八", "土士工エ", "干千于", "己已巳", "未末朱", "日曰目白", "大太犬丈", "天夭无", "王玉主壬", "田由甲申", "刀力カ", "夕タ", "卜ト", "又义叉", "戊戌戍成", "手毛", "牛午", "子孑孓", "几儿九", "方万", "贝见", "折拆析", "侯候", "微徽", "免兔", "问间闻", "治冶", "侍待", "住往佳", "辨辩辫", "晴睛", "清请情", "陪赔倍", "抵低", "代伐", "令今", "师帅", "名各", "本木", "券劵卷", "帐账", "官宫", "若苦", "拔拨", "哀衰", "历厉", "第笫", "乙z", "米来", "曲典", "享亨", "即既", "仅权", "全金", "支交文", "订计", "使便", "设没", "活话", "责贵", "费赀", "兹益", "审书",
];
const same = (x: string, y: string): boolean => x === y || ROWS.some((r) => r.includes(x) && r.includes(y));

/** Two or more letters that run together. */
const plain = (s: string): string => s.replace(/rn/g, "m").replace(/vv/g, "w").replace(/cl/g, "d").replace(/['’.,:;-]/g, "");

/**
 * Could one be the other, read badly? A single character that is not like the other settles it — but digits are only
 * alike to letters, never to other digits: 28,000 and 23,000 are two amounts, whatever they look like.
 */
export function looksAlike(a: string, b: string): boolean {
  const [x, y] = [[...plain(a)], [...plain(b)]];
  if (x.length === 0 || y.length === 0) return true;
  if (Math.abs(x.length - y.length) > 0) return false;
  let differ = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    if (/\d/.test(x[i]!) && /\d/.test(y[i]!)) return false;
    if (!same(x[i]!, y[i]!)) return false;
    differ++;
  }
  return differ > 0 ? differ <= Math.max(1, Math.floor(x.length / 2)) : true;
}
