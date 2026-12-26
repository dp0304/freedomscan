/**
 * Customs papers: the goods declarations of mainland China, Taiwan, Hong Kong, Japan and Korea, the US
 * entry summary, a parcel's declaration. They are boxes in a grid: the value stands below its label
 * (sometimes behind it on the same line) and what stands beside it is the next label, or there is a
 * column of labels with the values beside them.
 */
import type { Field } from "@freedomscan/schema";
import { best, cleanName, dateParser, idParser, labeled, labelRe, makeField, textParser, type Ctx, type Found, type Parser } from "./shared.ts";
import { isValidYmd, toIso } from "../util/dates.ts";

/** What such a paper calls itself, on folded text. */
export const CUSTOMS_WORDS =
  /報關單|报关单|[進出]口報單|[进出]口报单|轉口報單|(?:輸出入?|輸入|輸出)申告書|(?:수입|수출)신고(?:서|필증)|customs declaration|declaration of (?:goods|import|export)|(?:import|export) declaration|entry summary|zollanmeldung|declaration en douane|declaracion (?:de aduanas?|aduanera)|declaracao aduaneira|dichiarazione doganale/;

/** Letters of these labels that a recognizer takes for one another in small print. */
const ALIKE: Record<string, string> = { 货: "[货贷赁]", 貨: "[貨貸賃]", 申: "[申中由甲]", 賣: "[賣寶]" };
/** It may part a label's letters as well: the boxes are narrow. */
const labels = (list: string[]): RegExp => {
  labelRe(list); // known as titles, so that none of them is taken for a value
  return labelRe(list.map((l) => (/[\u3400-\u9fff\uac00-\ud7af]/.test(l) ? new RegExp([...l].map((c) => ALIKE[c] ?? c).join(" ?")) : l)));
};

const NUMBER = labels([
  "海关编号", "海關編號", "報單號碼", "报关单号", "報關單編號", "报关单编号", "報關單號", "申告番号", "신고번호",
  "declaration number", "declaration no", "entry number", "entry no", "filer code/entry number",
]);
const NUMBER_BEFORE = labels(["预录入编号", "預錄入編號"]);
const DECLARED = labels(["申报日期", "申報日期", "報關日期", "报关日期", "申告年月日", "申告日", "신고일자", "신고일", "declaration date", "date of declaration", "entry date"]);
const MOVED = labels(["出口日期", "進口日期", "进口日期", "輸出日期", "輸入日期", "import date", "export date", "date of export", "date of import"]);
const SENDER = labels([
  "境内发货人", "境外发货人", "境內發貨人", "境外發貨人", "發貨人", "发货人", "貨物輸出人", "出口人", "出口商", "輸出者", "수출자", "賣方國家、名稱", "賣方名稱",
  "exporter/shipper", "exporter", "shipper", "consignor",
]);
const RECIPIENT = labels([
  "境外收货人", "境内收货人", "境外收貨人", "境內收貨人", "收貨人", "收货人", "納稅義務人", "納稅義務人（中、英文）名稱", "進口人", "進口商", "輸入者", "수입자", "買方國家、名稱",
  "importer of record", "importer", "ultimate consignee", "consignee",
]);
/** The other boxes of such papers, so that none of them is taken for a name. */
labels([
  "貿易條件", "起岸價格", "起岸價格 CIF", "離岸價格", "離岸價格 FOB", "統一編號", "提單號數", "船（機）名及呼號（班次）", "淨重", "毛重", "淨重（公斤）", "數量（單位）", "完稅價格", "稅則號別", "貨物名稱、牌名、規格", "幣別", "匯率", "進口稅", "營業稅",
  "推廣貿易服務費", "稅費合計", "運輸方式", "运输方式", "运输工具名称及航次号", "提运单号", "监管方式", "征免性质", "许可证号", "启运港", "合同协议号", "贸易国（地区）", "运抵国（地区）", "启运国（地区）", "指运港", "离境口岸", "入境口岸", "包装种类", "成交方式", "运费",
  "保费", "杂费", "随附单证及编号", "标记唛码及备注", "项号", "商品编号", "商品名称及规格型号", "数量及单位", "单价/总价/币制", "原产国（地区）", "最终目的国（地区）", "境内货源地", "征免", "生产销售单位", "消费使用单位", "备案号", "货物存放地点",
]);
/** Labels end like this: an empty box leaves the next one's label where the value should be ("Importer: name and address" goes on). */
const NEXT_LABEL = /(?:人|日期|[关關][别別]|方式|编号|編號|[单單][号號]|口岸|(?:[国國]|地[区區][)）]?)|指[运運]港|[种種][类類]|件[数數]|千克[)）]?|[单單]位|性[质質]|名[称稱]|[号號][码碼]?)$|^(?:name|address|number|code)\b/i;

/** 20261130, also with the blanks a recognizer puts between boxed digits; else any date there is. */
const boxDate = (ctx: Ctx): Parser<string> => {
  const usual = dateParser(ctx);
  return (text, line, from) => {
    const m = /(?<!\d)(20\d{2}) ?([01]\d) ?([0-3]\d)(?!\d)/.exec(text.slice(from));
    if (m && isValidYmd(+m[1]!, +m[2]!, +m[3]!)) return { value: toIso(+m[1]!, +m[2]!, +m[3]!), start: from + m.index, end: from + m.index + m[0].length };
    return usual(text, line, from);
  };
};

const NUMBER_SHAPE = /(?=(?:[^\d]*\d){5})[A-Z0-9][A-Z0-9/-]*(?: [A-Z0-9/-]*\d[A-Z0-9/-]*)*/i;

/** A firm's name without the code printed behind it. */
const party: Parser<string> = (text, line, from) => {
  const v = textParser({ max: 80 })(text, line, from);
  if (!v) return null;
  // "JP SAMPLE TRADING CO., LTD.": the box asks for the country as well.
  const name = cleanName(v.value.replace(/\s*[(（[]?(?=(?:[^\d]*\d){6})[0-9A-Z-]{8,20}[)）\]]?$/, "").replace(/^[A-Z]{2}\s+(?=[A-Z][A-Z&.' -]{3})/, "")).replace(/(?<=[\u3400-\u9fff]) (?=[\u3400-\u9fff])/g, "");
  return name && /[^\d\s]{2}/.test(name) && !NEXT_LABEL.test(name) ? { ...v, value: name } : null;
};

/** Below the label is where the value belongs here, so that is no reason to doubt it. */
const BOX = { right: false, below: 1, conf: 0.97 } as const;
const BESIDE = { right: true, below: 0, conf: 0.94 } as const;

export const isCustomsPaper = (ctx: Ctx): boolean => ctx.body.slice(0, 8).some((l) => CUSTOMS_WORDS.test(l.folded));

export function extractCustoms(ctx: Ctx): Field[] {
  const fields: Field[] = [];
  const put = (key: string, found: Found | undefined) => found && fields.push(makeField(key, found));
  const number = idParser(NUMBER_SHAPE, { normalize: (s) => s.replace(/ /g, "").toUpperCase() });
  const find = <T extends string>(re: RegExp, parse: Parser<T>, conf: number): Found<T> | undefined => best(labeled(ctx, re, parse, { ...BOX, conf })) ?? best(labeled(ctx, re, parse, { ...BESIDE, conf: conf - 0.03 }));
  put("formNumber", find(NUMBER, number, 0.97) ?? find(NUMBER_BEFORE, number, 0.9));
  put("date", find(DECLARED, boxDate(ctx), 0.97) ?? find(MOVED, boxDate(ctx), 0.9));
  put("sender", find(SENDER, party, 0.97));
  put("recipient", find(RECIPIENT, party, 0.97));
  return fields;
}
