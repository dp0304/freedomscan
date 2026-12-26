import type { InboxItem } from "@freedomscan/schema";
import type { HueName } from "@freedomscan/ui/tokens";
import book from "@freedomscan/ui/art/icons/book.webp?url&no-inline";
import customs from "@freedomscan/ui/art/icons/customs.webp?url&no-inline";
import exam from "@freedomscan/ui/art/icons/exam.webp?url&no-inline";
import fillForm from "@freedomscan/ui/art/icons/fill_form.webp?url&no-inline";
import handwriting from "@freedomscan/ui/art/icons/handwriting_pad.webp?url&no-inline";
import idCard from "@freedomscan/ui/art/icons/id_card.webp?url&no-inline";
import idPhoto from "@freedomscan/ui/art/icons/id_photo.webp?url&no-inline";
import invoice from "@freedomscan/ui/art/icons/invoice.webp?url&no-inline";
import pdf from "@freedomscan/ui/art/icons/pdf.webp?url&no-inline";
import receipt from "@freedomscan/ui/art/icons/receipt.webp?url&no-inline";
import sign from "@freedomscan/ui/art/icons/sign.webp?url&no-inline";
import statement from "@freedomscan/ui/art/icons/statement.webp?url&no-inline";
import title from "@freedomscan/ui/art/icons/title.webp?url&no-inline";
import whiteboard from "@freedomscan/ui/art/icons/whiteboard.webp?url&no-inline";
import sceneBook from "@freedomscan/ui/art/scenes/book.webp?url&no-inline";
import sceneDelivered from "@freedomscan/ui/art/scenes/delivered.webp?url&no-inline";
import sceneEncrypt from "@freedomscan/ui/art/scenes/encrypt.webp?url&no-inline";
import sceneHero from "@freedomscan/ui/art/scenes/hero.webp?url&no-inline";
import sceneIdCard from "@freedomscan/ui/art/scenes/id_card.webp?url&no-inline";
import sceneExpired from "@freedomscan/ui/art/scenes/link_expired.webp?url&no-inline";
import sceneMissing from "@freedomscan/ui/art/scenes/link_missing.webp?url&no-inline";
import sceneOffline from "@freedomscan/ui/art/scenes/offline.webp?url&no-inline";
import scenePacket from "@freedomscan/ui/art/scenes/packet.webp?url&no-inline";
import scenePassport from "@freedomscan/ui/art/scenes/passport.webp?url&no-inline";
import sceneReceipt from "@freedomscan/ui/art/scenes/receipt.webp?url&no-inline";
import sceneSendPc from "@freedomscan/ui/art/scenes/send_pc.webp?url&no-inline";

/** The product's pictures (packages/ui/art) that these pages use, as files of their own: a page loads the ones it shows. */
const ICONS = { book, customs, exam, fill_form: fillForm, handwriting_pad: handwriting, id_card: idCard, id_photo: idPhoto, invoice, pdf, receipt, sign, statement, title, whiteboard };
const SCENES = {
  book: sceneBook,
  delivered: sceneDelivered,
  encrypt: sceneEncrypt,
  hero: sceneHero,
  id_card: sceneIdCard,
  link_expired: sceneExpired,
  link_missing: sceneMissing,
  offline: sceneOffline,
  packet: scenePacket,
  passport: scenePassport,
  receipt: sceneReceipt,
  send_pc: sceneSendPc,
};

export type IconArt = keyof typeof ICONS;
export type SceneArt = keyof typeof SCENES;

/** An illustrated icon. The name of the thing always stands next to it, so it is silent for screen readers. */
export function ArtIcon({ name, size = 40 }: { name: IconArt; size?: number }) {
  return <img className="art-icon" src={ICONS[name]} width={size} height={size} alt="" decoding="async" draggable={false} />;
}

export function Scene({ name, className }: { name: SceneArt; className?: string }) {
  return <img className={className ? `scene ${className}` : "scene"} src={SCENES[name]} alt="" decoding="async" draggable={false} />;
}

/** What a page has to say, as a picture on the tint of its hue. */
export function Stage({ scene, hue, children }: { scene: SceneArt; hue: HueName; children?: React.ReactNode }) {
  return (
    <div className="stage" data-hue={hue}>
      <Scene name={scene} />
      {children}
    </div>
  );
}

export interface Face {
  icon: IconArt;
  hue: HueName;
  /** The picture while the item has no pages yet. */
  scene: SceneArt;
}

const PLAIN: Face = { icon: "title", hue: "cobalt", scene: "hero" };
const CARD: Face = { icon: "id_card", hue: "teal", scene: "id_card" };
const PASSPORT: Face = { icon: "customs", hue: "sky", scene: "passport" };
const PHOTO: Face = { icon: "id_photo", hue: "sky", scene: "hero" };
const RECEIPT: Face = { icon: "receipt", hue: "sky", scene: "receipt" };
const BILL: Face = { icon: "invoice", hue: "coral", scene: "hero" };
const FORM: Face = { icon: "fill_form", hue: "teal", scene: "hero" };
const CONTRACT: Face = { icon: "sign", hue: "emerald", scene: "hero" };
const STATEMENT: Face = { icon: "statement", hue: "emerald", scene: "hero" };

/** The face of a requested item: the same picture and colour as in the apps. */
const FACES: Partial<Record<NonNullable<InboxItem["suggestedMode"]>, Face>> = {
  id_card: CARD,
  insurance_card: CARD,
  business_card: CARD,
  passport: PASSPORT,
  id_photo: PHOTO,
  receipt: RECEIPT,
  invoice: BILL,
  bill: BILL,
  form: FORM,
  tax_form: FORM,
  contract: CONTRACT,
  book: { icon: "book", hue: "amber", scene: "book" },
  exam_paper: { icon: "exam", hue: "coral", scene: "hero" },
  mistake: { icon: "exam", hue: "coral", scene: "hero" },
  handwritten_notes: { icon: "handwriting_pad", hue: "violet", scene: "hero" },
  whiteboard: { icon: "whiteboard", hue: "sky", scene: "hero" },
};

/** Items the requester typed by hand have no mode: their name picks the picture, nothing else. */
const WORDS: readonly (readonly [RegExp, Face])[] = [
  [/passport|護照|护照/i, PASSPORT],
  [/\bids?\b|id card|driver|licen[cs]e|證件|证件|身分證|身份證|身份证|駕照|驾照|健保卡/i, CARD],
  [/pay ?(stub|slip)|salary|bank|statement|薪|工資|工资|流水|對帳|对账|存摺|存折/i, STATEMENT],
  [/contract|lease|agreement|合約|合同|契約|租約|租约/i, CONTRACT],
  [/invoice|\bbills?\b|發票|发票|帳單|账单|繳費|缴费/i, BILL],
  [/receipt|收據|收据/i, RECEIPT],
  [/\bform\b|application|\btax\b|申請表|申请表|報稅|报税|完稅|完税/i, FORM],
  [/photo|照片|相片/i, PHOTO],
];

export function faceOf(item: InboxItem): Face {
  return (item.suggestedMode && FACES[item.suggestedMode]) || WORDS.find(([words]) => words.test(item.name))?.[1] || PLAIN;
}
