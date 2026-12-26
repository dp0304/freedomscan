/** Seller and buyer: names, tax numbers, addresses and accounts, and who they belong to. */
import { isNobody, isPaperTitle, isTransfer, withoutPaperTitle, withoutStampWords, writingOf } from "@freedomscan/core";
import type { Bounds } from "../types.ts";
import { INVOICE_LABELS, type InvoiceLabel } from "./labels.ts";
import { checkTaxId, normalizeTaxId } from "./tax-id.ts";
import type { InvoiceKind, InvoiceParty } from "./types.ts";
import { readAmounts } from "./values.ts";
import { found, foldText, type Labelled, labelOnly, lettersIn, neighbours, type Piece, printedText, scoresAt, type Value, valueText, type View } from "./view.ts";

export type Side = "buyer" | "seller";
export type Hit = Labelled<InvoiceLabel>;

const SIDE_TITLE = /^(?:(购买?方|购货单位|买方|买受人)|(销售?方|销货单位|卖方|营业人))(?:信息)?$/;
export const COMPANY = /\b(?:inc|llc|ltd|limited|corp|corporation|company|co|gmbh|ag|kg|ug|e\.?k|ohg|s\.?a|s\.?l|s\.?r\.?l|s\.?p\.?a|sarl|sas|bv|b\.v|nv|plc|pty|lda|ltda)\b\.?|株式会社|有限会社|合同会社|\(株\)|㈱|公司|集团|商店|商行|超市|便利店|百货|餐厅|饭店|酒店|药房|药店|工厂|事务所|中心|医院|大学|协会|基金会|企业社|工作室|门市部|经营部|[行社局院]$|주식회사|유한회사|㈜|\(주\)|(?<![\u0400-\u052f])(?:ооо|оао|зао|пао|ао|ип|тов|фоп|ат|ад|еоод|оод|доо|дооел|тоо)(?![\u0400-\u052f])|شركه|مؤسسه|(?<![\u0620-\u06d3])شركت|लिमिटेड|บริษัท|ห้างหุ้นส่วน/;
const squeeze = (s: string): string => s.replace(/\s+/g, "");
const letters = (s: string): number => lettersIn(foldText(s));

/** Digits and letters that look alike, for numbers whose alphabet or check digit rules one of them out. */
const LOOKALIKE: Record<string, string> = { O: "0D", Q: "0", D: "0", "0": "DO", I: "1", L: "1", "1": "L", S: "5", "5": "S", Z: "2", "2": "Z", B: "8", "8": "B3", "3": "8", G: "6", "6": "G8", U: "0V", V: "U", "4": "A", A: "4", "7": "1", T: "7", Y: "V" };

const DIGIT: Record<string, string> = { O: "0", Q: "0", D: "0", I: "1", L: "1", Z: "2", A: "4", S: "5", G: "6", T: "7", B: "8" };

/**
 * A tax number with misread characters put right. Letters where only digits can stand are certain. Beyond
 * that only the mainland's number has a check digit strong enough (1 in 31) to tell a misread character
 * from a wrong number, and only when it leaves exactly one way. `repaired` numbers should be looked at.
 * `scores`: of the characters without blanks. One that was read clearly is what stands on the paper: a
 * number printed wrong stays wrong.
 */
export function readTaxId(raw: string, country?: string, scores?: readonly number[]): { id: string; valid?: boolean; scheme: ReturnType<typeof checkTaxId>["scheme"]; repaired?: boolean } {
  let id = normalizeTaxId(raw);
  if (id.length === 18) {
    // Two characters for the kind of body, six digits for the place, nine for the body, one to check.
    const place = Array.from(id.slice(2, 8), (c) => DIGIT[c] ?? c).join("");
    id = (id.slice(0, 2) + place + id.slice(8)).replace(/O/g, "0").replace(/I/g, "1").replace(/S/g, "5").replace(/Z/g, "2").replace(/V/g, "U");
  }
  if (/^[\dOIl|]{8}$/.test(id) || /^[\dOI]{15}$/.test(id)) id = id.replace(/O/g, "0").replace(/[Il|]/g, "1");
  const first = checkTaxId(id, country);
  if (first.valid !== false || first.scheme !== "cn_uscc") return { ...first };
  // The scores of the characters that are left in the number.
  const clear = scores && Array.from(raw.replace(/\s/g, "")).flatMap((c, i) => (normalizeTaxId(c) ? [scores[i]! >= CLEAR] : []));
  const ways = new Set<string>();
  for (let i = 0; i < id.length; i++) {
    if (clear?.length === id.length && clear[i]) continue;
    for (const c of LOOKALIKE[id[i]!] ?? "") {
      if (i > 1 && i < 8 && !/\d/.test(c)) continue;
      const t = id.slice(0, i) + c + id.slice(i + 1);
      const r = checkTaxId(t, country);
      if (r.valid && r.scheme === first.scheme) ways.add(t);
    }
  }
  if (ways.size !== 1) return { ...first };
  return { id: [...ways][0]!, valid: true, scheme: first.scheme, repaired: true };
}

/** A misread character nearly always scores below this. */
const CLEAR = 0.95;

/** "11.222.333/0001-81": only the number of Brazil has a stroke in it. "EKU9003173C9", "FBBDRA90D17F205X": those of Mexico and of a person in Italy begin with more letters. */
const TAX_ID = /(?<![A-Z])(?:[A-ZÑ&]{3,4}[\s-]?\d{6}[\s-]?[0-9A-Z]{3}|[A-Z]{6}\d{2}[A-EHLMPRST]\d{2}[A-Z]\d{3}[A-Z])(?![0-9A-Z])|\d{2}\.?\d{3}\.?\d{3}\/\d{4}-?\d{2}(?!\d)|[A-Z]{0,2}\s?\d(?:[\s.\-–]?[0-9A-Z]){6,19}/i;

export function setTaxId(party: InvoiceParty, v: Value, country?: string): boolean {
  const text = valueText(v);
  const m = TAX_ID.exec(text);
  if (!m) return false;
  const r = readTaxId(m[0], country, scoresAt(v.piece, v.start + m.index, v.start + m.index + m[0].length));
  // A valid check digit vouches for every character.
  const f = found(v, r.id, v.start + m.index, v.start + m.index + m[0].length, r.repaired ? 0.7 : 1);
  if (r.valid && !r.repaired) f.confidence = Math.max(f.confidence, 0.97);
  if (r.valid === false) f.confidence = Math.min(f.confidence, 0.55);
  // A VAT number says more than a register number (SIRET) beside it.
  if (party.taxId && party.taxIdValid !== false && !(party.taxIdScheme === "other" && r.scheme !== "other")) return false;
  Object.assign(party, { taxId: f, taxIdScheme: r.scheme });
  if (r.valid !== undefined) party.taxIdValid = r.valid;
  else delete party.taxIdValid;
  return true;
}

/** "Узорак Трговина д.о.о. Тестна 5, 00000 Примерград": behind the form of the firm its address begins. */
const FORM_BEFORE_ADDRESS = /^\S.*?(?:\sд\.\s?о\.\s?о\.|\s(?:ДООЕЛ|ДОО|ЕООД|ООД|АД))(?=\s+\S.*\d)/;
/** The one who is paid stands in the box of the bank as well, among numbers of accounts. */
const PAYEE = /^(?:получатель|отримувач|одержувач|المستفيد)/;

/** 「판매자 정보」: the rest of a heading. */
const HEADS_A_BOX = /^(?:정보|내역|안내|상세|상세정보|확인)$/;
/** "Firma del locatore": a firm in German, a signature in Spanish and Italian. */
const SIGNATURE_OF = /^(?:del?|dell['’ao]?|do|da|di)\s(?!.*\p{Lu})/u;
/** "Lda. Carmen Rey Luna", behind the counter of a pharmacy in Spain: no legal form. */
const PHARMACIST = /^l(?:c?d)[ao]s?\.\s/;

/** A name without the punctuation and remarks around it. */
function setName(party: InvoiceParty, v: Value): void {
  // "ООО «Образец», ИНН 0000000001, г. Образцов …", "Prototipo Parking, S.A. - A00000417": all that is known about a firm on one line.
  const all = valueText(v);
  const raw = all.slice(0, FORM_BEFORE_ADDRESS.exec(all)?.[0].length ?? /,\s*(?:инн|єдрпоу|код |огрн|кпп|еик|булстат|пиб|унп|бин|иин|nif|cif|c\.i\.f|n\.i\.f|p\.? ?iva|vat|αφμ|사업자)(?![\p{L}])|\s+[-–·|]\s+(?=(?:[a-z]-?)?\d[\d./-]{6,}[a-z]?\s*$)/u.exec(foldText(all))?.index);
  const text = withoutStampWords(raw.replace(/^[\s:：,.;|*]+|[\s:：,;|*]+$/g, "").replace(/\s*(?:御中|様|殿|귀하|귀중|貴中)$/, ""));
  // 「发票专用章」, "VOID", "Table 12": what a stamp or a box says is nobody's name.
  if (letters(text) < 2 || party.name || isNobody(text) || SIGNATURE_OF.test(text) || HEADS_A_BOX.test(text)) return;
  const at = raw.indexOf(text);
  const line = text.replace(/\s*\n\s*/g, " ");
  // One company, one spelling: 北京(分)公司 is registered as 北京（分）公司.
  const name = /[\u3400-\u9fff]/.test(line) ? line.replace(/\s*[(（]\s*/g, "（").replace(/\s*[)）](?:\s+(?=[\u3400-\u9fff]))?/g, "）") : line;
  party.name = found(v, name, v.start + Math.max(0, at), v.start + Math.max(0, at) + text.length);
}

interface Zone {
  side: Side;
  page: number;
  box: Bounds;
}

/** The cells beside 购买方 and 销售方 titles. */
function zonesOf(view: View): Zone[] {
  const out: Zone[] = [];
  for (const p of view.pieces) {
    const m = SIDE_TITLE.exec(squeeze(p.fold).replace(/[:\n]/g, ""));
    if (!m || !p.table || !p.cell) continue;
    const { right } = neighbours(view, p);
    if (right?.cell && right.cell !== p.cell) out.push({ side: m[1] ? "buyer" : "seller", page: p.page.page, box: right.cell.box });
  }
  return out;
}

const inside = (b: Bounds, z: Bounds): boolean => (b[0] + b[2]) / 2 > z[0] && (b[0] + b[2]) / 2 < z[2] && (b[1] + b[3]) / 2 > z[1] && (b[1] + b[3]) / 2 < z[3];
const CONTEXT: ReadonlySet<InvoiceLabel> = new Set<InvoiceLabel>(["name", "taxId", "address", "addressPhone", "phone", "bankAccount", "bank", "account"]);

export interface Parties {
  seller: InvoiceParty;
  buyer: InvoiceParty;
}

const HONORIFIC = /(?:御中|様|殿|귀하|귀중|貴中)\s*$/;
const ADDRESSED = /^\s*(?:(?:herrn?|frau|mrs?\.?|ms\.?|mme|madame|monsieur|sr\.?|sra\.?|sig\.?|sig\.?ra|attn\.?:?|z\.\s?hd\.?|c\/o)\s+\S)/;

export function readParties(view: View, hits: readonly Hit[], kind: InvoiceKind, country: string | undefined): Parties {
  const out: Parties = { seller: {}, buyer: {} };
  const zones = zonesOf(view);
  const chinese = kind.startsWith("cn_");
  const names = hits.filter((h) => h.key === "name");
  const sum = chinese && !zones.length ? view.pieces.find((p) => /价税合计/.test(squeeze(p.fold))) : undefined;
  // 세금계산서 and 거래명세서 have the supplier on the left and the buyer on the right, with the same titles.
  const [one, two] = /세금계산서|거래명세|공급받는자/.test(squeeze(view.text)) && names.length === 2 ? names : [];
  // Beside each other, that is: two rows of one table touch each other in a photo.
  const beside = one && two && one.piece.page === two.piece.page && Math.min(one.piece.box[3], two.piece.box[3]) - Math.max(one.piece.box[1], two.piece.box[1]) > 0.3 * Math.min(one.piece.box[3] - one.piece.box[1], two.piece.box[3] - two.piece.box[1]);
  const buyerFrom = beside ? Math.max(one.piece.box[0], two.piece.box[0]) - Math.max(one.piece.size, 8) : undefined;
  let near: { side: Side; piece: Piece } | undefined;
  /** Whose value this is: from the cell it stands in, from the last party named above it, else from the order of the form. */
  const sideOf = (h: Hit): Side => {
    const zone = zones.find((z) => z.page === h.piece.page.page && inside(h.piece.box, z.box));
    if (zone) return zone.side;
    if (chinese && !zones.length && names.length === 2) {
      // Buyer first: above on paper invoices, on the left on digital ones.
      const [a, b] = names as [Hit, Hit];
      const stacked = Math.abs(a.piece.box[1] - b.piece.box[1]) > 3 * (b.piece.box[3] - b.piece.box[1]);
      const split = stacked ? (a.piece.box[1] + b.piece.box[1]) / 2 + (b.piece.box[3] - b.piece.box[1]) : (a.piece.box[2] + b.piece.box[0]) / 2;
      return (stacked ? h.piece.box[1] : h.piece.box[0]) < split ? "buyer" : "seller";
    }
    if (buyerFrom !== undefined && h.piece.page === one!.piece.page) return h.piece.box[0] >= buyerFrom ? "buyer" : "seller";
    if (sum && names.length === 1 && sum.page === h.piece.page) {
      // The other of the two was not read. The buyer stands above the goods, and on the left on digital invoices.
      const [x0, y0, x1] = h.piece.box;
      return y0 > sum.box[1] || (kind.startsWith("cn_digital") && x0 + x1 > h.piece.page.width) ? "seller" : "buyer";
    }
    if (near && near.piece.page === h.piece.page) {
      const [p, q] = [near.piece.box, h.piece.box];
      const line = Math.max(near.piece.size, h.piece.size, 1);
      // (What ends well to the left of "Spett.le" is the block of the other one.)
      if (q[1] - p[1] < line * 9 && q[1] >= p[1] - line && q[0] < p[2] + line * 12 && q[2] > p[0] - line * 4) return near.side;
    }
    return "seller";
  };
  const seller = hits.some((h) => h.key === "seller" && h.values.length > 0 && !PAYEE.test(h.piece.fold.slice(h.start)));
  for (const h of hits) {
    if (seller && h.key === "seller" && PAYEE.test(h.piece.fold.slice(h.start))) continue;
    const title = SIDE_TITLE.test(squeeze(h.piece.fold).replace(/:/g, ""));
    if (h.key === "buyer" || h.key === "seller") {
      near = { side: h.key, piece: h.piece };
      // "销售方：（章）" is a place for a stamp, 购买方信息 a title.
      if (!title && !(buyerFrom !== undefined && /^공급/.test(squeeze(h.piece.fold)))) for (const v of h.values.slice(0, 1)) {
        if (kind.startsWith("tw_") && /^\D{0,3}[\d\s]{8,}$/.test(valueText(v))) setTaxId(out[h.key], v, "TW");
        else setName(out[h.key], v);
      }
      continue;
    }
    if (h.key === "buyerTaxId" || h.key === "sellerTaxId") {
      for (const v of h.values) if (setTaxId(out[h.key === "buyerTaxId" ? "buyer" : "seller"], v, country)) break;
      continue;
    }
    // "TVA FR00…", "VAT GB123…": the name of the tax in front of a number, not of an amount.
    if (h.key === "tax" && h.values[0] && /^\s*[A-Z]{2}\s?[\dA-Z][\d\s.A-Z]{6,}/.test(valueText(h.values[0]))) setTaxId(out[sideOf(h)], h.values[0], country);
    if (!CONTEXT.has(h.key) || h.piece.block.type === "stamp") continue;
    const party = out[sideOf(h)];
    const v = h.values[0];
    if (!v) continue;
    if (h.key === "name") setName(party, v);
    else if (h.key === "taxId") for (const w of h.values) {
      if (setTaxId(party, w, country)) break;
    }
    else if (h.key === "address" && !party.address) party.address = found(v, valueText(v).trim());
    else if (h.key === "phone" && !party.phone) setPhone(party, v);
    else if (h.key === "addressPhone") {
      const text = valueText(v);
      const m = /(?:\(?\d{2,4}\)?[\s-]?)?\d{3,4}[\s-]?\d{4}(?:[\s-]?\d{1,4})?\s*$/.exec(text);
      const cut = m && m.index > 0 ? m.index : text.length;
      party.address ??= found(v, text.slice(0, cut).trim(), v.start, v.start + cut);
      if (m && m.index > 0) party.phone ??= found(v, m[0].trim(), v.start + cut, v.end);
    } else if (h.key === "bankAccount" || h.key === "bank" || h.key === "account") {
      const text = valueText(v);
      const m = (h.key === "account" ? /[A-Z]{0,2}\d(?:[\d\s-]{4,34}\d)?/i : /[A-Z]{0,2}\d{4}[\d\s-]{2,28}\d\s*$/i).exec(text);
      const cut = m ? m.index : text.length;
      if (h.key !== "account" && letters(text.slice(0, cut)) > 1) party.bank ??= found(v, text.slice(0, cut).trim(), v.start, v.start + cut);
      if (m) party.account ??= found(v, m[0].trim(), v.start + cut, v.start + cut + m[0].length);
    }
  }
  // 株式会社サンプル商事 御中
  if (!out.buyer.name) {
    const p = view.pieces.find((q) => HONORIFIC.test(q.text) && letters(q.text) > 3 && q.box[1] < q.page.height * 0.5);
    if (p) setName(out.buyer, { piece: p, start: 0, end: p.text.length, trust: 0.97 });
  }
  return out;
}

function setPhone(party: InvoiceParty, v: Value): void {
  const m = /\+?\(?\d[\d\s().-]{5,20}\d/.exec(valueText(v));
  if (m) party.phone = found(v, m[0], v.start + m.index, v.start + m.index + m[0].length);
}

/** Name and tax number in a stamp: 統一發票專用章, 发票专用章. */
export function fromStamps(view: View, seller: InvoiceParty, country: string | undefined): void {
  for (const page of view.doc.pages) for (const b of page.blocks) {
    if (b.type !== "stamp" || !b.text) continue;
    const own = view.pieces.filter((p) => p.block === b);
    const whole = (p: Piece): Value => ({ piece: p, start: 0, end: p.text.length, trust: 0.9 });
    const id = own.find((p) => new RegExp(country === "TW" ? "(?<!\\d)\\d(?:\\s?\\d){7}(?!\\s?\\d)" : "(?<![0-9A-Z])[0-9A-Z]{18}(?![0-9A-Z])").test(p.text));
    if (id && !seller.taxId) setTaxId(seller, whole(id), country);
    const name = own.find((p) => letters(p.text) >= 3 && COMPANY.test(p.fold)) ?? (id ? own.find((p) => letters(p.text) >= 3 && !/统一|编号|税务局|专用章|监制/.test(p.fold)) : undefined);
    if (name && !seller.name && !/税务局|监制/.test(name.fold)) setName(seller, whole(name));
  }
}

const TITLE_WORDS = /^(?:(?:tax |proforma |commercial |sales |vat )*(?:invoice|receipt|bill|statement|credit note|quotation)|rechnung|quittung|kassenbon|beleg|bewirtungsbeleg|facture|recu|ticket|factura(?: simplificada)?|recibo|fattura|ricevuta|scontrino|fatura|original|copy|duplicate|customer copy|merchant copy|领[収收]书|请求书|纳品书|见积书|レシート|收据|小票|购物小票|结账单|结帐单|账单|消费单|预结单|(?:商业|形式|税务|销售)?发票|发票联|记账联|抵扣联|存根联|顾客联|商户联|电子发票.*|统一发票.*|.*(?:普通|专用)发票|电子发票证明联|welcome.*|thank you.*|欢迎.*|谢谢.*|感谢.*|(?:中华)?民国.*)$/;
/** A title, also in two languages: "INVOICE 發票". */
const isTitle = (folded: string): boolean =>
  folded.split(/(?<=[a-z])[\s/·|-]+(?=[\u3400-\u9fff])|(?<=[\u3400-\u9fff])[\s/·|-]+(?=[a-z])/)
    .every((part) => TITLE_WORDS.test(/[\u3400-\u9fff]/.test(part) && squeeze(part).length < 12 ? squeeze(part) : part.trim()));
const NOT_NAME = /https?:|www\.|@|\.com|^\W*\d[\d\s\W]*$|^(?:tel|phone|fax|date|电话|地址|传真)|\b(?:street|road|avenue|ave|suite|str\.|strasse|platz|weg)\b.*\d|\d.*\b(?:street|road|avenue|suite|lane|st|rd|blvd|drive)\b/;

/** The company that wrote the paper, when no label names it: large, high on the page, with a legal form. */
export function guessSeller(view: View, parties: Parties, kind: InvoiceKind, usedCells: ReadonlySet<unknown>, buyerLabel: Piece | undefined): void {
  const { seller, buyer } = parties;
  if (seller.name) return;
  const page = view.doc.pages[0];
  // Core looks for the shop on papers in Korean and other scripts, and knows more about them than size and place.
  const text = page && printedText(view);
  if (!page || !text || writingOf(text).main || (text.match(/[가-힣]/g) ?? []).length > 0.3 * lettersIn(foldText(text)) || isTransfer(foldText(text))) return;
  const sizes = view.pieces.filter((p) => p.page === page && p.size > 0).map((p) => p.size).sort((a, b) => a - b);
  const usual = sizes[Math.floor(sizes.length / 2)] ?? 1;
  let best: { v: Value; score: number } | undefined;
  for (const p of view.pieces) {
    if (p.page !== page || (p.cell && usedCells.has(p.cell)) || p.block.type === "figure" || p.block.type === "stamp") continue;
    // "Example GmbH · Example Road 7 · 00000 Town"
    const end = /\s*[·•|｜]\s*|\s{3,}/.exec(p.text)?.index ?? p.text.length;
    const text = p.text.slice(0, end).trim();
    const f = foldText(text).trim();
    if (letters(withoutStampWords(text)) < 2 || isNobody(text) || text.length > 60 || isTitle(f) || (isPaperTitle(text) && withoutPaperTitle(text) === text) || /\b(?:thank|welcome|merci|danke|gracias|grazie)\b|谢谢|歡迎|欢迎|ありがとう/.test(f) || NOT_NAME.test(f) || readAmounts(text).some((a) => a.currency || a.decimals === 2)) continue;
    if (HONORIFIC.test(text) || (buyer.name && squeeze(buyer.name.value) === squeeze(text))) continue;
    // "Mr. Donut" is a shop on its receipt, in the type of the text "Mrs. Jane Doe" is who the letter goes to.
    if (kind !== "receipt" && p.size < usual * 1.15 && ADDRESSED.test(p.fold)) continue;
    // "Beispiel & Partner KG / Frau Erika Mustermann" in one type: over the person stands the firm that the letter goes to.
    if (view.pieces.some((q) => q.page === page && Math.abs(q.box[0] - p.box[0]) < p.size && q.box[1] > p.box[1] && q.box[1] - p.box[3] < p.size && Math.abs(q.size / p.size - 1) < 0.15 && ADDRESSED.test(q.fold))) continue;
    if (buyerLabel && p.box[1] >= buyerLabel.box[1] - 2 && p.box[1] - buyerLabel.box[1] < p.size * 9 && Math.min(p.box[2], buyerLabel.box[2] + p.size * 14) > Math.max(p.box[0], buyerLabel.box[0] - p.size)) continue;
    const furniture = p.block.type === "text" && (p.block.role === "header" || p.block.role === "footer");
    const company = COMPANY.test(f) && !PHARMACIST.test(f);
    const y = p.box[1] / page.height;
    if (!company && (y > 0.35 || p.text.includes(":") || p.text.includes("："))) continue;
    const score = (company ? 3 : 0) + (furniture ? 1 : 0) + Math.min(2.5, Math.max(-0.5, (p.size / usual - 1) * 3)) + (kind === "receipt" ? 2.5 : 1.5) * Math.max(0, 1 - y * 3) - (p.cell ? 1 : 0) - (/\d{3}/.test(f) ? 1.5 : 0) - (p.text.length > 40 ? 1 : 0);
    // "PARRILLA LA PROTOTIPO | de Prototipo Gastronómica S.R.L."
    const start = company ? (/^\s*(?:de|di)\s+(?=\p{Lu})/u.exec(p.text)?.[0].length ?? 0) : 0;
    if (score > 1 && (!best || score > best.score + 1e-6)) best = { v: { piece: p, start, end, trust: company ? 0.93 : 0.85 }, score };
  }
  if (best) setName(seller, best.v);
  // 「安心診所 醫療費用收據」: what the paper is stands behind who wrote it.
  const { name } = parties.seller;
  if (name) name.value = withoutPaperTitle(name.value) || name.value;
}

/** The address window of a letter: name, street, postcode with town, without any label. */
export function guessBuyer(view: View, parties: Parties): void {
  if (parties.buyer.name) return;
  const page = view.doc.pages[0];
  if (!page) return;
  const free = view.pieces.filter((p) => p.page === page && !p.table && p.block.type === "text" && p.box[1] < page.height * 0.45 && p.box[0] < page.width * 0.5);
  for (const town of free) {
    if (!/^(?:[a-z]{1,2}-)?\d{4,5}\s+[a-z]{3}|\b[a-z]{2}\s+\d{5}(?:-\d{4})?$|\b[a-z]{1,2}\d[a-z\d]?\s*\d[a-z]{2}$/.test(town.fold.trim())) continue;
    let top = town;
    let steps = 0;
    for (;;) {
      const above = free.find((p) => Math.abs(p.box[0] - top.box[0]) < top.size * 0.8 && p.box[1] < top.box[1] && top.box[1] - p.box[3] < top.size * 1.6);
      if (!above || steps > 4) break;
      top = above;
      steps++;
    }
    if (steps < 2 || top.text === parties.seller.name?.text || letters(top.text) < 4 || /[:：]/.test(top.text) || labelOnly(top.text, INVOICE_LABELS)) continue;
    setName(parties.buyer, { piece: top, start: 0, end: top.text.length, trust: 0.85 });
    return;
  }
}
