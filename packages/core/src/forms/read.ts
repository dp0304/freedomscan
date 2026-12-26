/**
 * Reading a whole form: what every blank asks for, and about whom. A label alone doesn't tell: the telephone
 * behind an emergency contact is not the applicant's, the second 「姓名」 belongs to somebody else, "Date" next to
 * a signature is today. When in doubt a blank stays empty: a wrong value is worse than none.
 */
import type { Locale } from "@freedomscan/schema";
import { formLanguage, readLabel, wordsOfName, type FormLanguage, type LabelRead } from "./label.ts";
import { plain } from "./places.ts";
import type { Asked, DateUnit, FormBlank, FormOptions, ReadBlank, Whose } from "./types.ts";
import { PARENTS, PAST, TOPICS } from "./words.ts";

export interface Understood extends ReadBlank {
  field: FormBlank;
  read: LabelRead;
  /** One place for the year, the month or the day of a date. */
  part?: DateUnit;
  /** More than one thing at once ("Name and address"), in the order of the label. */
  also?: Asked[];
  /** Asked for a second time, or behind somebody else's name. */
  repeated?: boolean;
  /** The label is in Latin script beside a Chinese one: "姓 Family name". */
  bilingual: boolean;
  /** The language of the Latin labels of the form. */
  latin: Locale;
  /** The form is about a child, and a parent fills it in. */
  ofPupil?: boolean;
}

const has = (s: string | undefined): s is string => Boolean(s && /[^\s\d_.:：()（）*-]/.test(s));

const xOf = (f: FormBlank): readonly [number, number] | null => {
  const box = f.box ?? f.places?.[0]?.box;
  return box ? [box[0], box[2]] : null;
};
const below = (f: FormBlank, over: { x0: number; x1: number }): boolean => {
  const at = xOf(f);
  return Boolean(at && Math.min(at[1], over.x1) - Math.max(at[0], over.x0) > 0.4 * Math.min(at[1] - at[0], over.x1 - over.x0));
};

/** What is printed at the blank, or what its program calls it. */
const textOf = (f: FormBlank): string => (f.kind === "checkbox" && has(f.question) ? f.question : has(f.label) ? f.label : wordsOfName(f.name));

const EMPTY: LabelRead = { asks: [], own: null, pupil: false, person: false, other: null, office: false, thing: false, units: [], cjk: false, latin: false };

/** Things every contact person is asked for too. */
const CONTACT = new Set<Asked>(["name", "familyName", "givenName", "latinName", "phone", "mobile", "homePhone", "workPhone", "email", "address", "relationship"]);
const NAMES = new Set<Asked>(["name", "familyName", "givenName", "middleName", "middleInitial", "latinName", "latinFamilyName", "latinGivenName"]);
const ADDRESS_PARTS = new Set<Asked>(["city", "state", "postalCode", "cityLine", "district"]);
/** What makes up the first line of an address. */
const STREET = new Set<Asked>(["address", "street", "houseNumber", "unit"]);
/** The label of a date that only says how the years are counted. */
const ERA_ALONE = /^[\s:：]*(?:中\s*華\s*)?(?:民\s*國|民国)[\s:：]*$|^[\s:：]*(?:令和|西元|西暦|公元)[\s:：]*$/;
/** Asked more than once without meaning anybody else. */
const REPEATS = new Set<Asked>(["signature", "today", "relationship"]);

/** What identifies one person. */
const ABOUT = new Set<Asked>(["idNumber", "passportNumber", "licenseNumber", "birthDate", "birthPlace", "sex", "nationality", "age", "occupation", "employer"]);

/** Kinds of address a form asks for side by side; "": it doesn't say. A card has one. */
export function addressKind(f: FormBlank): "mail" | "registered" | "home" | "" {
  const t = f.label ?? "";
  if (/通訊|通讯|聯絡|联系|郵寄|邮寄|送貨|收货|寄送|mailing|postal|correspondence|送付|郵送|postanschrift|correspond|notificaciones/i.test(t)) return "mail";
  if (/戶籍|户籍|户口|永久|permanent|本籍|住民票|meldeadresse/i.test(t)) return "registered";
  return /居住|現居|现居|現住|现住|目前|current|present|residential|home|자택|현주소/i.test(t) ? "home" : "";
}

/** Same thing for the question whether it was asked before. */
const same = (u: Pick<Understood, "asks" | "field">): string => (u.asks === "street" || u.asks === "address" ? `address:${addressKind(u.field)}` : u.asks!);

/** A whole name after its parts is somebody else's, and the other way round. */
function wasAsked(asked: ReadonlySet<string>, u: Understood): boolean {
  if (asked.has(same(u))) return true;
  if (u.asks === "name") return asked.has("familyName") && asked.has("givenName");
  return (u.asks === "familyName" || u.asks === "givenName") && asked.has("name");
}

function firstRead(f: FormBlank, lang: FormLanguage): { read: LabelRead; confidence: number; asks: Asked | null; also?: Asked[]; part?: DateUnit; locale: Locale } {
  const read = readLabel(textOf(f), lang);
  const hint = f.hint ? readLabel(f.hint, lang) : EMPTY;
  const locale = read.cjk && lang.cjk ? lang.cjk : lang.latin;
  if (f.kind === "signature") return { read, asks: "signature", confidence: 1, locale };

  // Each script by itself: 「地址 Address in Taiwan」 is clear in Chinese.
  const scored = read.asks
    .map((a) => {
      let c = a.bare ? (a.unknown ? 0.4 : 0.9) : Math.max(0.5, 0.96 - 0.13 * a.unknown);
      if (read.thing) c -= a.bare ? 0.6 : 0.3;
      return { ...a, c };
    })
    .sort((a, b) => b.c - a.c || Number(a.bare) - Number(b.bare) || a.at - b.at);
  const top = scored[0];
  let part: DateUnit | undefined;
  const units = read.units.filter((x) => x !== "era");
  const single = units.length === 1 ? units[0] : undefined;
  if (single && !f.units && (top?.ask === "birthDate" || top?.ask === "today" || top?.ask === "passportExpiry" || top?.ask === "passportIssueDate" || !top)) part = single;
  if (!top && f.kind === "text") {
    // 「申請人：＿＿＿（簽章）」 wants a hand, 「申請人：＿＿＿」 the name.
    if (read.person) return hint.asks.some((a) => a.ask === "signature") ? { read, asks: "signature", confidence: 0.9, locale } : { read, asks: "name", confidence: 0.78, locale };
    // 「中華民國　　年　　月　　日」 under a form is the day it was filled in; in a PDF each part can have a field.
    if (f.units?.includes("day") && ERA_ALONE.test(f.label ?? "")) return { read, asks: "today", confidence: 0.8, locale };
    if (part && ERA_ALONE.test((f.label ?? "").replace(/[年月日]\s*$/, ""))) return { read, asks: "today", confidence: 0.8, locale, part };
  }
  if (!top) return { read, asks: f.kind === "checkbox" && !has(f.question) && isSex(f.label ?? "") ? "sex" : null, confidence: 0.9, locale, ...(part ? { part } : {}) };

  // Several things in one script are several things: "Name and address", 「姓名／電話」.
  const said = scored.filter((a) => a.cjk === top.cjk && a.c >= 0.5);
  // The "first" of "First social security number" counts, it asks for no given name.
  const names = said.some((a) => !a.bare && NAMES.has(a.ask)) || said.every((a) => NAMES.has(a.ask));
  const together = said.filter((a) => names || !a.bare || !NAMES.has(a.ask) || a.ask === "name").sort((a, b) => a.at - b.at).map((a) => a.ask);
  // "Address (number, street, apt.)" is one thing said at length; with the city in it, it is all of it.
  if (together.length > 1 && together.every((a) => STREET.has(a) || ADDRESS_PARTS.has(a)) && together.some((a) => STREET.has(a))) {
    if (hint.other === "person" && !read.other) read.other = "person";
    const whole = together.some((a) => a === "city" || a === "cityLine" || a === "postalCode");
    return { read, asks: whole ? "address" : together.some((a) => a !== "address") ? "street" : "address", confidence: Math.max(top.c, 0.83), locale };
  }
  // "Name, address (number, street), city, state, and ZIP code" are two.
  const lives = together.some((a) => STREET.has(a)) ? together.filter((a) => STREET.has(a) || ADDRESS_PARTS.has(a)) : [];
  const things = lives.length > 1 ? together.flatMap((a): Asked[] => (a === lives[0] ? ["address"] : lives.includes(a) ? [] : [a])) : together;
  const also = things.length > 1 ? things : undefined;
  if (hint.other === "person" && !read.other) read.other = "person";
  return { read, asks: top.ask, confidence: top.c, locale, ...(also ? { also } : {}), ...(part ? { part } : {}) };
}

/** Whose a label is by its own words; undefined: it doesn't say. */
function whoseOf(read: LabelRead, asks: Asked | null, also?: readonly Asked[]): Whose | undefined {
  if (read.office) return "office";
  if (read.other === "person") return "other";
  // 「公司名稱及地址」, "Employer address": all of it is the company's.
  if (read.asks.some((a) => a.ask === "employer") && (also ?? read.asks.map((a) => a.ask)).some((a) => a !== "employer" && a !== "occupation")) return "other";
  // "Employer" asks where somebody works, "Employer's address" is not their address.
  if (read.other === "org" && asks !== "employer" && asks !== "occupation") return "other";
  return read.own ? "own" : undefined;
}

/** "Male" and "Female" as boxes with nothing else around them. A single letter could be anything. */
const isSex = (label: string): boolean => /^\W*(?:male|female|男性?|女性?|남|여|남성|여성|mannlich|männlich|weiblich|homme|femme|masculino?|féminin|feminin|femenino|feminino|hombre|mujer|maschile|femminile|maschio|femmina)\W*$/i.test(label);

interface Spot {
  page: number;
  x: number;
  y: number;
  h: number;
}
const spotOf = (f: FormBlank): Spot | null => {
  const box = f.box ?? f.places?.[0]?.box;
  return box ? { page: f.page ?? f.places?.[0]?.page ?? 1, x: box[0], y: (box[1] + box[3]) / 2, h: box[3] - box[1] } : null;
};

/** Rows of blanks from top to bottom, each from left to right; without places the order they came in. */
export function rowsOf(fields: readonly FormBlank[]): number[][] {
  const at = fields.map(spotOf);
  if (at.some((s) => !s)) return fields.map((_, i) => [i]);
  const order = fields.map((_, i) => i).sort((a, b) => at[a]!.page - at[b]!.page || at[a]!.y - at[b]!.y);
  const rows: number[][] = [];
  for (const i of order) {
    const s = at[i]!;
    const row = rows.at(-1);
    const first = row && at[row[0]!]!;
    if (row && first && first.page === s.page && Math.abs(first.y - s.y) < Math.max(0.006, 0.45 * Math.min(first.h, s.h))) row.push(i);
    else rows.push([i]);
  }
  for (const r of rows) r.sort((a, b) => at[a]!.x - at[b]!.x);
  return rows;
}

export function understandForm(fields: readonly FormBlank[], opts: FormOptions = {}): Understood[] {
  const lang = formLanguage(fields.flatMap((f) => [textOf(f), ...(f.section ? [f.section] : [])]), opts.locale);
  const out = fields.map((field): Understood => {
    const { read, asks, confidence, also, part, locale } = firstRead(field, lang);
    return { name: field.name, field, read, asks, whose: whoseOf(read, asks, also) ?? "unclear", confidence, locale, latin: lang.latin, bilingual: read.cjk && read.latin, ...(also ? { also } : {}), ...(part ? { part } : {}) };
  });
  const rows = rowsOf(fields);
  const order = rows.flat();
  const settled = out.map((u) => whoseOf(u.read, u.asks, u.also) !== undefined);

  // The part of the form it stands in.
  const titles = new Map<string, LabelRead>();
  const titleOf = (f: FormBlank): LabelRead => {
    if (!f.section) return EMPTY;
    if (!titles.has(f.section)) titles.set(f.section, readLabel(f.section, lang));
    return titles.get(f.section)!;
  };
  // "Personal details", 「申請人資料」; a title that speaks of both ("Patient and emergency contact") settles nothing.
  const sectionOf = (f: FormBlank): Whose | undefined => {
    const read = titleOf(f);
    return read.office ? "office" : read.other && read.own ? undefined : read.other ? "other" : read.own ? "own" : undefined;
  };
  out.forEach((u, i) => {
    const s = sectionOf(fields[i]!);
    if (!s || u.whose === "office") return;
    if (s === "office") [u.whose, settled[i]] = ["office", true];
    else if (s === "other" && u.read.own !== "sure") [u.whose, settled[i]] = ["other", true];
    else if (s === "own" && !settled[i]) [u.whose, settled[i]] = ["own", true];
  });

  // A title that nobody could read may be 「代理人資料」.
  out.forEach((u, i) => {
    if (!settled[i] && /\ufffd/.test(fields[i]!.section ?? "")) [u.whose, settled[i]] = ["unclear", true];
  });
  // 「工作經歷」, "Employment history": the company asked for there is not today's.
  out.forEach((u, i) => {
    if (!settled[i] && u.asks !== null && u.asks !== "signature" && u.asks !== "today" && PAST.test(plain(fields[i]!.section ?? ""))) [u.whose, settled[i]] = ["unclear", true];
  });
  neighbours(out, order);
  lists(out, rows);
  hands(out, rows, settled, (f) => titleOf(f).other === "person" && !TOPICS.test(plain(f.section!)));
  parties(out, rows, settled);
  people(out, rows, settled);
  dates(out, rows, order);
  // On a school form with a parent on it, what is asked about "the pupil" is not the parent's.
  if (out.some((u) => PARENTS.test(`${textOf(u.field)} ${u.field.section ?? ""}`)) && out.some((u) => u.read.pupil && u.asks !== null && NAMES.has(u.asks))) for (const u of out) if (u.asks !== "today" && u.asks !== "signature") u.ofPupil = true;
  for (const u of out) if (u.asks === null) u.whose = u.whose === "own" ? "unclear" : u.whose;
  return out;
}

/** The small words before the day and the place of a birth. */
const ON_DAY = /^(?:il|le|am|el|em|on)$/;
const AT_PLACE = /^(?:a|in|en|em|at)$/;

/** What a label means beside the ones around it. */
function neighbours(out: Understood[], order: readonly number[]): void {
  const at = (k: number): Understood | undefined => out[order[k] ?? -1];
  const near = (k: number, reach: number, test: (u: Understood) => boolean): boolean => {
    for (let d = 1; d <= reach; d++) if ([k - d, k + d].some((n) => at(n) && at(n)!.field.section === at(k)!.field.section && test(at(n)!))) return true;
    return false;
  };
  order.forEach((i, k) => {
    const u = out[i]!;
    const before = at(k - 1);
    if (u.asks === "name" && !u.also) {
      // "Nom" beside "Prénom" is the family name, "Nombre" beside "Apellidos" the given one.
      const short = (u.locale === "de" || u.locale === "fr") && u.read.asks.some((a) => a.bare);
      if ((u.locale === "de" || u.locale === "fr") && (near(k, 2, (x) => x.asks === "givenName") || (short && out.some((x) => x.asks === "givenName" && x.field.section === u.field.section)))) u.asks = "familyName";
      // Alone it can be either.
      else if (short) u.confidence = Math.min(u.confidence, 0.75);
      if (u.asks === "name" && u.read.asks.some((a) => a.bare) && near(k, 2, (x) => x.asks === "familyName")) u.asks = "givenName";
    } else if (u.asks === "expiry" || u.asks === "issueDate") {
      const paper = [before, at(k - 2)].find((x) => x && (x.asks === "passportNumber" || x.asks === "licenseNumber" || x.asks === "idNumber") && x.field.section === u.field.section);
      const expiry = u.asks === "expiry";
      if (paper?.asks === "passportNumber" && !paper.also) u.asks = expiry ? "passportExpiry" : "passportIssueDate";
      else if (paper?.asks === "licenseNumber" && expiry) u.asks = "licenseExpiry";
      else if (paper) u.asks = null;
    } else if (u.asks === null && u.field.kind === "text" && before && before.field.section === u.field.section && ((before.asks === "birthPlace" && ON_DAY.test(plain(textOf(u.field)))) || (before.asks === "birthDate" && AT_PLACE.test(plain(textOf(u.field)))))) {
      // "nato/a a ____ il ____", "né(e) le ____ à ____": one sentence with two blanks in it.
      [u.asks, u.confidence] = [before.asks === "birthPlace" ? "birthDate" : "birthPlace", 0.85];
    } else if (u.asks === "houseNumber" && u.read.asks[0]!.bare && before?.asks !== "street" && before?.asks !== "address") u.asks = null;
    else if (u.asks === "unit" && u.read.asks[0]!.bare && !near(k, 2, (x) => x.asks === "street" || x.asks === "address")) u.asks = null;
    else if (u.asks === "country" && u.read.asks.some((a) => a.bare) && !near(k, 3, (x) => x.asks !== null && (ADDRESS_PARTS.has(x.asks) || x.asks === "address" || x.asks === "street"))) u.confidence = Math.min(u.confidence, 0.45);
    else if (u.asks === "title" && !u.field.options?.length && u.field.kind !== "checkbox") u.asks = null;
    // A mark ("x") or a name of one letter only counts between its kind.
    else if ((u.asks === "middleInitial" || u.asks === "familyName" || u.asks === "givenName" || u.asks === "middleName") && u.read.asks.every((a) => a.bare) && !u.read.cjk && !near(k, 2, (x) => x.asks !== null && NAMES.has(x.asks))) u.asks = null;
  });
  // "Address" with city and postal code of their own is the street.
  order.forEach((i, k) => {
    const u = out[i]!;
    if (u.asks !== "address" || u.also) return;
    for (let d = 1; d <= 6; d++) {
      const x = at(k + d);
      if (!x || x.field.section !== u.field.section || x.asks === "address" || x.asks === "street") break;
      if (x.asks && ADDRESS_PARTS.has(x.asks) && !(x.asks === "postalCode" && u.read.cjk && !out.some((o) => o.asks === "city" || o.asks === "state"))) {
        u.asks = "street";
        break;
      }
    }
  });
}

/** The same label over and over in one column: a list of people or days, no question about one. */
function lists(out: Understood[], rows: readonly number[][]): void {
  const columns = new Map<string, Understood[]>();
  for (const row of rows) {
    // Rows of a list look the same from one end to the other.
    const look = row.map((i) => textOf(out[i]!.field)).join("|");
    for (const i of row) {
      const u = out[i]!;
      const s = spotOf(u.field);
      if (!u.asks || !s || u.field.kind === "checkbox" || u.asks === "signature") continue;
      const key = `${u.asks}|${u.field.section ?? ""}|${s.page}|${Math.round(s.x * 40)}|${look}`;
      columns.set(key, [...(columns.get(key) ?? []), u]);
    }
  }
  for (const list of columns.values()) {
    if (list.length < 3) continue;
    for (const u of list) [u.whose, u.repeated, u.confidence] = ["unclear", true, Math.min(u.confidence, 0.3)];
  }
}

/** Signatures: a row of people of an office signs, and the one hand of a form is its writer's, whatever title stands above. `titled`: the title above names a person. */
function hands(out: Understood[], rows: readonly number[][], settled: boolean[], titled: (f: FormBlank) => boolean): void {
  for (const row of rows) {
    // 「報銷人＿＿ 主管＿＿ 會計＿＿」
    const signs = row.filter((i) => out[i]!.asks === null && out[i]!.field.kind === "text" && (out[i]!.read.other === "person" || out[i]!.read.office));
    if (signs.length) for (const i of row) if (out[i]!.read.person) [out[i]!.asks, out[i]!.confidence] = [null, 0.5];
  }
  const all = out.flatMap((u, i) => (u.asks === "signature" && u.whose !== "office" ? [i] : []));
  const pageOf = (i: number): number => spotOf(out[i]!.field)?.page ?? 1;
  for (const i of all) {
    const { whose, read, field } = out[i]!;
    if (whose !== "other" || read.office || read.other !== null) continue;
    // Several forms in one file have one each; but so have the pages of a landlord and a tenant.
    if (all.length === 1 || (all.every((j) => j === i || pageOf(j) !== pageOf(i)) && !titled(field))) [out[i]!.whose, settled[i]] = ["own", true];
  }
}

/** Two sides of a contract beside each other: what stands below one belongs to it. */
function parties(out: Understood[], rows: readonly number[][], settled: boolean[]): void {
  let sides: { x: number; whose: Whose; section: string | undefined }[] = [];
  for (const row of rows) {
    const said = row.filter((i) => settled[i] && (out[i]!.read.own || out[i]!.read.other === "person") && out[i]!.whose !== "office" && spotOf(out[i]!.field));
    if (said.length) {
      const list = said.map((i) => ({ x: spotOf(out[i]!.field)!.x, whose: out[i]!.whose, section: out[i]!.field.section }));
      sides = said.length === row.length && new Set(list.map((s) => s.whose)).size > 1 ? list : [];
      continue;
    }
    if (!sides.length || row.some((i) => !spotOf(out[i]!.field) || out[i]!.field.section !== sides[0]!.section)) continue;
    // As many blanks as there are sides, or it is a row across both.
    if (row.length !== sides.length) continue;
    row.forEach((i, n) => {
      const side = sides[n]!;
      if (settled[i] || Math.abs(spotOf(out[i]!.field)!.x - side.x) > 0.16) return;
      [out[i]!.whose, settled[i]] = [side.whose, true];
    });
  }
}

/** Whose the blanks are whose labels don't say. */
function people(out: Understood[], rows: readonly number[][], settled: readonly boolean[]): void {
  /** What was asked about the person of the form so far. */
  const asked = new Set<string>();
  /** Behind a line about somebody else: their telephone may follow in the next one. */
  interface Wake {
    section: string | undefined;
    x0: number;
    x1: number;
    /** It was in the row right above. */
    near: boolean;
  }
  let wake: Wake | null = null;
  const signs = out.filter((u) => u.asks === "signature" && u.whose !== "office").length;
  let box: Understood | null = null;
  let last: Whose = "unclear";
  let page = 1;
  for (const row of rows) {
    const list = row.map((i) => out[i]!);
    const on = spotOf(list[0]!.field)?.page ?? 1;
    const first = on > page;
    page = on;
    // 「姓名 __ 關係 __ 電話 __」 is a row about a relative, whatever comes before.
    const relative = list.some((u) => u.asks === "relationship");
    let other = false;
    let any = false;
    let [x0, x1] = [1, 0];
    for (const i of row) {
      const u = out[i]!;
      if (u.whose === "other") {
        other = true;
        if (u.asks === null || CONTACT.has(u.asks)) {
          any = true;
          const at = xOf(u.field);
          if (at) [x0, x1] = [Math.min(x0, at[0]), Math.max(x1, at[1])];
        }
      }
      if (u.read.own === "sure") {
        other = false;
        wake = null;
      }
      if (settled[i] || u.repeated) {
        if (u.whose === "own" && u.asks && !u.part) asked.add(same(u));
        continue;
      }
      if (u.asks === null) continue;
      // The boxes of one question stand side by side.
      const twin = u.field.kind === "checkbox" && box?.asks === u.asks && box.field.group === u.field.group;
      box = u.field.kind === "checkbox" ? u : null;
      if (twin) {
        u.whose = last;
        continue;
      }
      const again = !REPEATS.has(u.asks) && !u.part && wasAsked(asked, u);
      if (other || (relative && u.asks !== "signature")) {
        u.whose = "other";
        any = true;
      } else if (wake && wake.section === u.field.section && CONTACT.has(u.asks)) u.whose = again ? "other" : "unclear";
      // The identity number right below the landlord's name is the landlord's.
      else if (wake?.near && wake.section === u.field.section && ABOUT.has(u.asks) && below(u.field, wake)) [u.whose, any] = ["unclear", true];
      else if (again) {
        const s = spotOf(u.field);
        // A name at the head of every page, or in print beside the one signature, is the same person's.
        const head = s && s.page > 1 && s.y < 0.14;
        const byHand = NAMES.has(u.asks) && signs === 1 && row.some((j) => out[j]!.asks === "signature" && out[j]!.whose !== "other");
        if (head || byHand) [u.whose, u.confidence] = ["own", Math.min(u.confidence, 0.85)];
        // Another form in the same file begins with it as well; that is worth a look.
        else if (first && NAMES.has(u.asks)) [u.whose, u.confidence] = ["own", Math.min(u.confidence, 0.7)];
        else {
          [u.whose, u.repeated] = ["unclear", true];
          // Behind a second name stands the telephone of a second person.
          if (NAMES.has(u.asks)) other = any = true;
        }
      } else {
        u.whose = "own";
        if (!u.part) asked.add(same(u));
      }
      last = u.whose;
    }
    if (relative) any = true;
    if (any) {
      const before = wake as Wake | null;
      wake = { section: list[0]!.field.section, near: true, ...(x0 < x1 || !before ? { x0, x1 } : { x0: before.x0, x1: before.x1 }) };
    }
    else if (list.some((u) => u.whose === "own" && u.asks && !CONTACT.has(u.asks) && u.asks !== "signature" && u.asks !== "today")) wake = null;
    else if (wake) wake = { ...(wake as Wake), near: false };
  }
}

/** Year, month and day in fields of their own, and the date beside a signature. */
function dates(out: Understood[], rows: readonly number[][], order: readonly number[]): void {
  let day: Understood | null = null;
  order.forEach((i) => {
    const u = out[i]!;
    if (u.part && u.asks) day = u;
    else if (u.part && day && day.field.section === u.field.section) {
      // "Date of birth: month [ ] day [ ] year [ ]"
      [u.asks, u.whose, u.confidence] = [day.asks, day.whose, Math.min(day.confidence, 0.85)];
    } else if (!u.part) day = u.asks === "birthDate" || u.asks === "today" ? u : null;
  });
  const signed = new Set<Understood>();
  rows.forEach((row, n) => {
    if (row.some((i) => out[i]!.asks === "signature")) for (const m of [n, n + 1]) for (const i of rows[m] ?? []) signed.add(out[i]!);
  });
  // The dates of a list are those of its rows.
  const all = out.filter((u) => u.asks === "today" && !u.part && !u.repeated);
  for (const u of all) {
    const by = rows.find((r) => r.some((i) => out[i] === u))!.map((i) => out[i]!).find((x) => x.asks === "signature");
    if (by && by.whose !== "unclear") u.whose = by.whose;
    // "Date" all alone may be the day of anything; beside a signature or in words it is today.
    else if (u.read.asks.every((a) => a.bare) && !signed.has(u) && all.length > 1) [u.whose, u.confidence] = ["unclear", 0.4];
  }
}

/** What every blank of a form asks for, and about whom. */
export function readForm(fields: readonly FormBlank[], opts: FormOptions = {}): ReadBlank[] {
  return understandForm(fields, opts).map(({ name, asks, whose, confidence, locale }) => ({ name, asks, whose, confidence, locale }));
}
