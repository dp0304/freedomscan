/**
 * Whether a paper is in Korean, Spanish, Portuguese or Italian. Rules that only make sense in one of them (a day written
 * "01 01 1990", clauses of a lease, the two sides of a 세금계산서) ask here first, so papers in other languages never meet them.
 */
import { fold1to1, scriptCounts } from "./text.ts";

export type Speech = "ko" | "es" | "pt" | "it";

/** Words of papers and of sentences that only one of these languages has, or that at least the others here write differently. Without accents. */
const WORDS: Record<Exclude<Speech, "ko"> | "en" | "fr" | "de", string> = {
  es: "el los las y con una del fecha nombre apellidos apellido importe cuenta pago vencimiento arrendador arrendataria arrendatario nacimiento validez trabajador calle factura efectivo tarjeta gracias compra poliza asegurado ciudad ayuntamiento certifica empresa domicilio titular cantidad descripcion precio debito abono cargo cobro emision expedicion periodo contrato firma cliente direccion telefono documento identidad nacionalidad sexo permiso conducir conduccion reino espana mexico paciente diagnostico hospital medico recibo nomina liquido salario seguro prima extracto saldo plazo electricidad agua notificacion multa reduccion moneda pesos desde hasta forma pagado incluido articulo recibido vivienda receta enero febrero mayo junio julio septiembre octubre noviembre diciembre",
  pt: "o os as do da dos das em com uma ao fatura vencimento nome apelido sobrenome morada endereco valor conta pagamento emissao nascimento validade senhorio locador locataria inquilina lda ltda cnpj cpf rua obrigado loja cartao extrato apolice trabalhador outorgante recibo descricao quantidade numero data cliente contrato documento cidadao nacionalidade sexo habilitacao registro republica portuguesa brasil atestado medico clinica salario liquido beneficiario pagador boleto periodo saldo eletricidade energia renda aluguel prazo seguro segurado premio certificado curso concluiu assunto camara consumidor desconto referencia ou nao receituario comprimido janeiro fevereiro maio junho julho setembro outubro novembro dezembro",
  it: "il lo gli la della dello dei di e per con una fattura scadenza cognome nome importo conto indirizzo via locatore conduttore conduttrice nascita rilascio totale pagamento bolletta polizza contraente assicurato azienda dipendente comune provincia codice fiscale partita iva ritenute cedolino paga paziente referto ricevuta scontrino grazie contanti residenza certificato certifica data numero cliente contratto documento commerciale cittadinanza sesso repubblica italiana patente guida medico ospedale retribuzione netto premio estratto saldo durata energia periodo descrizione quantita prezzo imponibile bonifico gennaio febbraio maggio giugno luglio settembre ottobre dicembre",
  en: "the and of for to is with your you number name address date amount payment customer due account tenant landlord this that by from invoice receipt patient policy",
  fr: "le les des du et pour est une dans par facture montant nom prenom adresse numero locataire bailleur loyer releve compte date vous votre notre rue echeance payer releve assurance societe",
  de: "der die das und fur ist nicht mit von den dem ein eine rechnung datum betrag summe kunde konto strasse miete vermieter mieter vertrag nummer bis zum vom gehalt versicherung geburtsdatum gultig",
};
const LISTS = Object.entries(WORDS).map(([k, list]) => [k, new Set(list.split(" "))] as const);
/** What nobody else prints: the tax numbers, the forms of firms, the money. ("Lda. Carmen Rey" at the head of a line is a pharmacist in Spain.) */
const SIGNS: [Exclude<Speech, "ko">, RegExp][] = [
  ["es", /\b(?:c\.?i\.?f\.?|n\.?i\.?f\.?|dni|n\.i\.e\.?)\s*:?\s*(?:[a-z]-?\d{7}[\da-z]|\d{8}-?[a-z])\b|\brfc\b|\bcfdi\b|\bcurp\b|\bs\.?l\.?u?\.?(?=\s|,|$)|\bde c\.?v\b|\birpf\b|\bnit\b|\bc\/\s?[a-z]/],
  ["pt", /\bcnpj\b|\bcpf\b|r\$|(?<=[^\n] )lda\b|\bltda\b|\bnipc\b|\bmultibanco\b|\bnif:? ?\d{9}\b|\bn\.?o do (?:cliente|documento)\b/],
  ["it", /\bp\.? ?iva\b|\bcodice fiscale\b|\bc\.f\.|\bs\.r\.l\b|\bs\.p\.a\b|\bspett\.le\b|\bdott\.(?:\s?ssa)?(?![a-z])|\bsig\.(?:ra|na)\b|\bgent\.ma\b/],
];

/** … and the letters that only one of these languages has: a form with ten words on it is known by "circulação". */
const LETTERS: [Exclude<Speech, "ko">, RegExp][] = [
  ["es", /[ñ¿¡]/i],
  ["pt", /\p{L}ção\b|\p{L}ções\b|ã[eo]s?(?!\p{L})|\p{L}Ç(?:ÃO|ÕES)/u],
  ["it", /\b(?:dell|nell|all|sull|un)['’]\p{L}|(?<!\p{L})(?:è|più|perché|sarà|verrà)(?!\p{L})|\p{L}ità(?!\p{L})/iu],
];

const memo: { text: string; speech: Speech | undefined }[] = [];

export function speechOf(text: string): Speech | undefined {
  const known = memo.find((m) => m.text === text);
  if (known) return known.speech;
  const speech = found(text);
  memo.unshift({ text, speech });
  memo.length = Math.min(memo.length, 4);
  return speech;
}

function found(text: string): Speech | undefined {
  const sc = scriptCounts(text);
  if (sc.hangul >= 6 && sc.hangul > sc.han + sc.kana && sc.hangul > 0.15 * sc.latin) return "ko";
  if (sc.han + sc.kana + sc.hangul > 0.1 * sc.latin) return undefined;
  const folded = fold1to1(text);
  const said = new Set(folded.match(/[a-z]+/g) ?? []);
  const score = new Map<string, number>(LISTS.map(([k]) => [k, 0]));
  for (const [k, list] of LISTS) for (const w of said) if (list.has(w)) score.set(k, score.get(k)! + 1);
  for (const [k, re] of SIGNS) if (re.test(folded)) score.set(k, score.get(k)! + 3);
  for (const [k, re] of LETTERS) if (re.test(text)) score.set(k, score.get(k)! + 2);
  const [first, second] = [...score].sort((a, b) => b[1] - a[1]);
  // Three words are enough on a slip from a till; the next language has to be clearly behind.
  if (!first || first[1] < 3 || first[1] <= (second?.[1] ?? 0) || !/^(?:es|pt|it)$/.test(first[0])) return undefined;
  return first[0] as Speech;
}
