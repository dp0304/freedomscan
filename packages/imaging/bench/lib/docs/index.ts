import type { DocSpec } from "./common.ts";
import { idCardBack, idCardFront, passportDoc } from "./cards.ts";
import { examDoc } from "./exam.ts";
import { bookDoc, receiptDoc, screenDoc, whiteboardDoc } from "./misc.ts";
import { contractDoc, customsDoc, invoiceDoc, notesDoc, showThroughDoc } from "./paper.ts";

export type { DocSpec } from "./common.ts";

export function allDocs(): DocSpec[] {
  return [
    contractDoc(),
    invoiceDoc(),
    idCardFront(),
    idCardBack(),
    passportDoc(),
    examDoc(),
    customsDoc("pink"),
    customsDoc("yellow"),
    bookDoc(),
    whiteboardDoc(),
    receiptDoc(),
    showThroughDoc(),
    screenDoc(),
    notesDoc(),
  ];
}
