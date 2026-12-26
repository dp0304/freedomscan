/**
 * Watches the network while it writes: a digit is only let through when it goes on with a number that
 * stands in the sentence. "28,500" can't become "28,5000" or "2,850", and no number comes from nowhere.
 */
import { END, type Guard } from "../nmt/network.ts";

const isDigit = (c: string): boolean => c >= "0" && c <= "9";

/** `numbers`: what may be written, each as often as it is in the list. `mark`: letter in front of a stand-in ("X1"). */
export function numberGuard(piece: (id: number) => string, numbers: readonly string[], mark: string): Guard {
  let left = [...numbers];
  /** The number that is being written, and the character before it. */
  let open = "";
  let before = "";

  const without = (list: readonly string[], used: string): string[] => {
    const i = list.indexOf(used);
    return list.filter((_, n) => n !== i);
  };
  const run = (text: string): { open: string; before: string; left: string[] } | null => {
    let [o, b, l] = [open, before, left];
    /** Closes the number; dots and dashes behind it belong to the sentence. */
    const close = (): boolean => {
      const n = o.replace(/\D+$/, "");
      if (!l.includes(n)) return false;
      l = without(l, n);
      o = "";
      return true;
    };
    for (const c of text) {
      if (o) {
        if (l.some((n) => n.startsWith(o + c))) {
          o += c;
          b = c;
          continue;
        }
        if (!close() || (isDigit(c) && isDigit(b))) return null;
      }
      if (isDigit(c)) {
        o = (b === mark ? mark : "") + c;
        if (!l.some((n) => n.startsWith(o))) return null;
      }
      b = c;
    }
    return { open: o, before: b, left: l };
  };
  return {
    may(id) {
      if (id === END) return open === "" || left.includes(open.replace(/\D+$/, ""));
      const text = piece(id);
      if (open === "" && !/\d/.test(text)) return true;
      return run(text) !== null;
    },
    wrote(id) {
      const next = run(piece(id));
      if (next) ({ open, before, left } = next);
    },
  };
}
