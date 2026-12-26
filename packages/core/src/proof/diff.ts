/** What changed between two texts, in pieces a person can read. */
import { isHan, isHangul, isKana } from "../util/text.ts";
import type { DiffPart } from "./types.ts";

/** Chinese and Japanese by character, other scripts by word; blanks and signs on their own. */
function tokens(s: string): string[] {
  const out: string[] = [];
  let word = "";
  const flush = (): void => {
    if (word) out.push(word);
    word = "";
  };
  for (const c of s) {
    const cp = c.codePointAt(0)!;
    if (isHan(cp) || isKana(cp)) {
      flush();
      out.push(c);
    } else if (/[A-Za-z0-9À-ɏͰ-ӿ]/.test(c) || isHangul(cp) || cp > 0xffff) word += c;
    else if (/['’.,]/.test(c) && /[A-Za-z0-9]$/.test(word) && !/['’.,]$/.test(word)) word += c;
    else {
      flush();
      out.push(c);
    }
  }
  flush();
  // "end." is a word and a stop; "1,234.5" and "don't" are one.
  return out.flatMap((t) => (t.length > 1 && /['’.,]$/.test(t) ? [t.slice(0, -1), t.slice(-1)] : [t]));
}

type Op = { op: DiffPart["op"]; n: number };
const LIMIT = 1500;

/** Myers' O(ND) on two lists; null when they differ in more than LIMIT places. */
function myers(a: readonly string[], b: readonly string[]): Op[] | null {
  const [n, m] = [a.length, b.length];
  const max = Math.min(n + m, LIMIT);
  const v = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(max - d, max + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1]! < v[max + k + 1]!) ? v[max + k + 1]! : v[max + k - 1]! + 1;
      if (d === 0) x = 0;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[max + k] = x;
      if (x >= n && y >= m) return walk(trace, d, n, m);
    }
  }
  return null;
}

function walk(trace: Int32Array[], d0: number, n: number, m: number): Op[] {
  const back: Op[] = [];
  const add = (op: Op["op"], k: number): void => {
    if (k <= 0) return;
    const last = back[back.length - 1];
    if (last?.op === op) last.n += k;
    else back.push({ op, n: k });
  };
  let [x, y] = [n, m];
  for (let d = d0; d > 0; d--) {
    // `trace[d]` holds the furthest points after d − 1 steps, for diagonals −d … d.
    const at = (k: number): number => trace[d]![k + d] ?? -1;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = at(pk);
    const py = px - pk;
    const same = Math.min(x - px, y - py) - 0;
    const diag = down ? x - px : y - py;
    add("same", Math.max(0, Math.min(same, diag)));
    add(down ? "ins" : "del", 1);
    x = px;
    y = py;
  }
  add("same", x);
  return back.reverse();
}

function run(a: string[], b: string[]): DiffPart[] {
  // The equal beginning and end need no search.
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const out: DiffPart[] = [];
  const push = (op: DiffPart["op"], text: string): void => {
    if (!text) return;
    const last = out[out.length - 1];
    if (last?.op === op) last.text += text;
    else out.push({ op, text });
  };
  push("same", a.slice(0, s).join(""));
  const [ma, mb] = [a.slice(s, a.length - e), b.slice(s, b.length - e)];
  const ops = ma.length && mb.length ? myers(ma, mb) : null;
  if (ops) {
    let [i, j] = [0, 0];
    for (const o of ops) {
      if (o.op === "ins") push("ins", mb.slice(j, (j += o.n)).join(""));
      else {
        push(o.op, ma.slice(i, (i += o.n)).join(""));
        if (o.op === "same") j += o.n;
      }
    }
  } else {
    push("del", ma.join(""));
    push("ins", mb.join(""));
  }
  push("same", a.slice(a.length - e).join(""));
  return out;
}

/** Changes side by side ("del" before "ins"), and no lonely equal comma or character between two of them. */
function tidy(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let del = "";
  let ins = "";
  const flush = (): void => {
    if (del) out.push({ op: "del", text: del });
    if (ins) out.push({ op: "ins", text: ins });
    del = "";
    ins = "";
  };
  parts.forEach((p, i) => {
    if (p.op === "del") del += p.text;
    else if (p.op === "ins") ins += p.text;
    else {
      const next = parts[i + 1];
      const after = parts[i + 2];
      const ahead = (next?.text.length ?? 0) + (after && after.op !== "same" ? after.text.length : 0);
      const small = [...p.text].length === 1 && p.text !== "\n" && del.length + ins.length > 2 && ahead > 2;
      if (next && (del || ins) && (small || /^[ \t]+$/.test(p.text))) {
        del += p.text;
        ins += p.text;
      } else {
        flush();
        out.push({ ...p });
      }
    }
  });
  flush();
  const joined: DiffPart[] = [];
  for (const p of out) {
    const last = joined[joined.length - 1];
    if (last?.op === p.op) last.text += p.text;
    else joined.push(p);
  }
  return joined;
}

/**
 * Differences from `before` to `after`. All "same" and "del" parts together are `before`, all
 * "same" and "ins" parts are `after`.
 */
export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return before ? [{ op: "same", text: before }] : [];
  // Lines first, so that long texts stay quick; then the words inside the lines that changed.
  const lines = (s: string): string[] => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const rough = run(lines(before), lines(after));
  const out: DiffPart[] = [];
  let del = "";
  let ins = "";
  const flush = (): void => {
    if (del || ins) out.push(...run(tokens(del), tokens(ins)));
    del = "";
    ins = "";
  };
  for (const p of rough) {
    if (p.op === "del") del += p.text;
    else if (p.op === "ins") ins += p.text;
    else {
      flush();
      out.push(p);
    }
  }
  flush();
  return tidy(out);
}
