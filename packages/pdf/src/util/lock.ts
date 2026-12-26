/** What a password has to do beside encrypting the pages. */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFStream, PDFString, type PDFContext, type PDFObject } from "@cantoo/pdf-lib";

/**
 * pdf-lib encrypts streams and leaves every string as it is. The title, what was typed into a form, notes, bookmarks
 * and the names of attachments could be read without the password, and came out garbled for those who had it: programs
 * decrypt strings, too (ISO 32000-2 §7.6.2). Right before the file is written; `context` can't be used afterwards.
 */
export function lockStrings(context: PDFContext): void {
  const { security } = context;
  if (!security) return;
  // A container may hang in two objects. With AES-256 all of them have the same key.
  const done = new Set<PDFObject>();
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    // (What tells how the file is locked can't be locked itself.)
    if (ref === context.trailerInfo.Encrypt) continue;
    const lock = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    const locked = (o: PDFObject | undefined): PDFObject | null => {
      if (o instanceof PDFString || o instanceof PDFHexString) return PDFHexString.of(Array.from(lock(o.asBytes()), (b) => b.toString(16).padStart(2, "0")).join(""));
      if (o) inside(o);
      return null;
    };
    const inside = (o: PDFObject): void => {
      if (done.has(o)) return;
      done.add(o);
      if (o instanceof PDFStream) inside(o.dict);
      else if (o instanceof PDFArray) o.asArray().forEach((x, i) => {
        const s = locked(x);
        if (s) o.set(i, s);
      });
      else if (o instanceof PDFDict) {
        // The bytes of a signature stay, they are not a text.
        const signature = o.has(PDFName.of("ByteRange"));
        for (const [key, x] of o.entries()) {
          if (signature && key === PDFName.of("Contents")) continue;
          const s = locked(x);
          if (s) o.set(key, s);
        }
      }
    };
    const s = locked(object);
    if (s) context.assign(ref, s);
  }
}

/**
 * A password as the standard wants it (RFC 4013). "ＡＢＣ" typed with a Chinese keyboard is "ABC", and an accent is the
 * same in one part or in two. Adobe's and Apple's programs do this to what is typed, others take it as it is.
 */
export const preparedPassword = (typed: string): string =>
  typed
    .replace(/[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/gu, " ")
    .replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200c\u200d\u2060\ufe00-\ufe0f\ufeff]/gu, "")
    .normalize("NFKC") || typed;
