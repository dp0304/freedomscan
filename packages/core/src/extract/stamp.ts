import { hanKey } from "../util/hanfold.ts";
import { fold1to1 } from "../util/text.ts";

/** What a stamp is for, in front of 「專用章」 or 「章」. Matched in simplified characters, like everything here. */
const USE =
  "(?:统一|免用|电子|增值税|普通|发票|收据|票据|财务|会计|出纳|现金|结算|结账|缴费|收费|收款|付款|退款|押金|存款|贷款|汇款|核销|审核|审批|登记|备案|合同|契约|报价|投标|招标|业务|受理|营业|签收|收件|收文|发文|收货|发货|提货|验收|出库|入库|仓库|物流|报关|报检|检验|检疫|检测|化验|质检|质量|校对|档案|资料|处方|药品|诊断|证明|病历|医疗|医保|门诊|急诊|住院|出院|挂号|体检|放射|预约|接种|人事|劳动|教务|注册|报名|学籍|招生|考试|成绩|毕业|户口|户籍|税务|征税|公证|鉴定|评估|工程|施工|竣工|技术|采购|销售|售后|维修|保修|理赔|承保|物业|车辆)";
/** Whose stamp it is: 「公司大小章」, 「負責人章」, 「藥師章」. */
const WHOSE = "(?:法人|法定代表人|负责人|代表人|经办人|承办人|主管|会计|出纳|药师|医师|公司|单位|大小|店|校)";
/** 「收訖」, 「現金付訖」: paid, in one word over the paper. */
const SETTLED = "(?:现金|银行|转账|款项|货款|已)?[收付]讫";
const FIRM_BEFORE = "(?<=[\\s(司团行处局署厅院所部店社厂校会馆站心学园队]|国[小中]|高中)";

const WORDS = new RegExp(
  [
    `[\\s(]*${USE}*专用[章印].*$`,
    `[\\s(]*(?:公|监制|${SETTLED}|骑缝)章\\)?\\s*$`,
    // "文峰印章" cuts seals: behind the name of a firm the word belongs to the stamp.
    `${FIRM_BEFORE}[\\s(]*(?:印|${USE}+|${WHOSE}{1,2})?章\\)?\\s*$`,
    `${FIRM_BEFORE}[\\s(]*(?:校?印|关防|钤记|邮戳|日戳|戳[记章])\\)?\\s*$`,
    `${FIRM_BEFORE}[\\s(]*${SETTLED}\\)?\\s*$`,
    "\\s*\\((?:盖?章|签[章字]|印|인|직인)\\)\\s*$",
    // 「株式会社ミホン商事 社印」, "주식회사 견본상사 직인", "Sample Trading Ltd. (Company Chop)"
    "(?:之印|\\s(?:社印|角印|丸印|代表者印|代表取缔役印|印)|(?<=[\\uac00-\\ud7af)]\\s)(?:직인|인감|날인|대표이사\\s?인)|[\\s,(]+(?:company|corporate|official|common)\\s+(?:stamp|seal|chop)\\)?)\\s*$",
  ].join("|"),
);

/**
 * A name without what is cut into the stamp beside it ("示例有限公司发票专用章") or printed where the
 * stamp goes ("销售方：（章）"). Empty when nothing else is there. In a PDF both are ordinary text.
 */
export function withoutStampWords(name: string): string {
  const folded = hanKey(fold1to1(name));
  const at = folded.length === name.length ? WORDS.exec(folded)?.index : undefined;
  return at === undefined ? name : name.slice(0, at).trimEnd();
}

/** A text by its letters alone: "Company stamp / seal" → "companystampseal", 「騎縫章（2）」 → "骑缝章". */
export const lettersKey = (text: string): string => hanKey(fold1to1(text)).replace(/[^a-z\u3005-\u3007\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/g, "");

const STAMP = new RegExp(`^(?:${USE}*专用[章印]|(?:${USE}+|${WHOSE}{1,2}|[公印私名签盖钢圆方核戳]|骑缝|监制|${SETTLED}|(?:全国|北京|上海|[\\u4e00-\\u9fff]{1,6}[省市])?统一发票监制)章|${SETTLED})处?$`);
/** What is stamped or printed over a paper in one word, and where somebody stamps or signs. */
const MARKS = new Set(
  `作废|附件|正本|副本|影本|复印件|复印无效|样本|样张|样票|测试|存根|核对无误|与原件相符|与原件一致|与正本相符|已收款|已付款|已缴费|已报销|已核销|验讫|检讫|核讫|结讫|印鉴|戳记|章戳|邮戳|日戳|钢印|校印|关防|骑缝|骑缝处|签章处|盖章处|盖印处|盖店章处|盖骑缝章处|签名处|签字处|此处盖章|请盖章|主管核章|承办人核章
邮票|印花|印花税票|贴印花处|印花粘贴处|印花黏贴处|贴邮票处|照片|相片|贴照片处|照片粘贴处|照片黏贴处|以下空白|同上|自行存查|请妥善保存|请勿折叠|续下页|接下页
領収印|収納印|受領印|検印|受付印|社印|代表者印|認印|実印|角印|丸印|確認印|承認印|担当印|日付印|捺印|押印|印|印紙|収入印紙|済|済印|領収済|支払済|受付済|検収済|控|控え|写し|見本|押印欄|確認欄|消印|割印|契印|訂正印|公印|公印省略|職印|店印|発行印|照合印|会計印|出納印|取扱印
직인|인감|직인생략|도장|날인|인|수납인|영수필|검인|접수인|사본|원본|간인|회사직인|대표자인|법인인감|사용인감|수입인지|우표
stamp|seal|chop|company stamp|company seal|company chop|official stamp|official seal|corporate seal|common seal|notary seal|school seal|stamp here|seal here|stamp and signature|signature and stamp|company stamp and signature|sign here|paid|paid in full|paid with thanks|received|received with thanks|approved|copy|copy only|file copy|office copy|draft|sample|specimen|void|cancelled|posted|not valid|confidential|urgent|original|duplicate|triplicate|true copy|certified true copy|office use only|for office use only|official use only|for official use only|affix stamp here|place stamp here|postage paid|past due|overdue|final notice|second notice|not negotiable|non negotiable|entered|filed|completed|rejected|returned|photo|affix photo here|notary public
stempel|firmenstempel|dienstsiegel|siegel|praxisstempel|stempel und unterschrift|unterschrift und stempel|unterschrift|bezahlt|dankend erhalten|betrag erhalten|storniert|kopie|zweitschrift|duplikat|entwurf|muster|ungultig|entwertet|eingegangen|erledigt|gebucht|gepruft|genehmigt|cachet|tampon|cachet et signature|signature et cachet|cachet de l'entreprise|cachet commercial|acquitté|payé|reçu|annulé|copie|copie conforme|certifié conforme|duplicata|spécimen|comptabilisé|validé|bon pour accord|lu et approuvé
sello|sello y firma|firma y sello|firma|pagado|recibido|cancelado|anulado|copia|duplicado|sin valor|sin valor comercial|originale|copia conforme|saldato|quietanzato|timbro|timbro e firma|firma e timbro|pagato|ricevuto|annullato|carimbo|carimbo e assinatura|assinatura|pago|recebido|cópia|quitado|via do cliente|via do estabelecimento`
    .split(/[|\n]/)
    .map(lettersKey),
);

/** Nothing but what is cut into a stamp, written across a paper, or printed where a stamp goes: 「发票专用章」, 「合同專用章（1）」, 「骑缝章」, 「現金收訖」, 「領収印」, "Company stamp". */
export function isStampText(text: string): boolean {
  const key = lettersKey(text.replace(/[(（][一二三四五六七八九十]{1,3}[)）]/g, ""));
  return STAMP.test(key) || MARKS.has(key);
}
