/**
 * comparePdfText (§8.4 比對): word-level diff of the text of two PDFs (CJK compared per character).
 * Lines are diffed first (fast on long documents), then changed blocks word by word.
 */
import type { PdfBytes, TextDiffChunk } from "../types.ts";
import { extractText } from "../extract.ts";
import { isNoSpaceScript } from "../util/text.ts";

type Op = "equal" | "insert" | "delete";

/** Myers O((N+M)·D) diff. Returns null if the edit distance exceeds `maxD`. */
function myers<T>(a: readonly T[], b: readonly T[], maxD: number): { op: Op; item: T }[] | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, maxD);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  const out: { op: Op; item: T }[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const vd = trace[d]!;
    const k = x - y;
    const prevK = k === -d || (k !== d && vd[offset + k - 1]! < vd[offset + k + 1]!) ? k + 1 : k - 1;
    const prevX = vd[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) out.push({ op: "equal", item: a[--x]! }), y--;
    if (x === prevX) out.push({ op: "insert", item: b[--y]! });
    else out.push({ op: "delete", item: a[--x]! });
  }
  while (x > 0 && y > 0) out.push({ op: "equal", item: a[--x]! }), y--;
  return out.reverse();
}

function diffWithFallback<T>(a: readonly T[], b: readonly T[], maxD = 4000): { op: Op; item: T }[] {
  // Trim common prefix/suffix first.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const mid =
    myers(a.slice(pre, a.length - suf), b.slice(pre, b.length - suf), maxD) ?? [
      ...a.slice(pre, a.length - suf).map((item) => ({ op: "delete" as Op, item })),
      ...b.slice(pre, b.length - suf).map((item) => ({ op: "insert" as Op, item })),
    ];
  return [...a.slice(0, pre).map((item) => ({ op: "equal" as Op, item })), ...mid, ...a.slice(a.length - suf).map((item) => ({ op: "equal" as Op, item }))];
}

/** Words, single CJK characters and whitespace runs (normalized to " " or "\n"). */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  let word = "";
  const flush = () => {
    if (word) out.push(word);
    word = "";
  };
  for (const ch of text) {
    if (/\s/.test(ch)) {
      flush();
      const ws = ch === "\n" ? "\n" : " ";
      const last = out[out.length - 1];
      if (last === " " || last === "\n") out[out.length - 1] = last === "\n" || ws === "\n" ? "\n" : " ";
      else out.push(ws);
    } else if (isNoSpaceScript(ch.codePointAt(0)!)) {
      flush();
      out.push(ch);
    } else word += ch;
  }
  flush();
  return out;
}

function push(chunks: TextDiffChunk[], op: Op, text: string): void {
  if (!text) return;
  const last = chunks[chunks.length - 1];
  if (last && last.op === op) last.text += text;
  else chunks.push({ op, text });
}

/** Diff two texts: lines first, then words inside changed blocks. */
export function diffText(a: string, b: string): TextDiffChunk[] {
  const la = a.split("\n");
  const lb = b.split("\n");
  const lines = diffWithFallback(la, lb, 2000);
  const chunks: TextDiffChunk[] = [];
  let del: string[] = [];
  let ins: string[] = [];
  const flush = () => {
    if (!del.length && !ins.length) return;
    const words = diffWithFallback(tokenize(del.join("\n")), tokenize(ins.join("\n")));
    for (const w of words) push(chunks, w.op, w.item);
    // keep the line structure: a changed block ends with a newline on both sides
    push(chunks, "equal", "\n");
    del = [];
    ins = [];
  };
  for (const l of lines) {
    if (l.op === "equal") {
      flush();
      push(chunks, "equal", `${l.item}\n`);
    } else if (l.op === "delete") del.push(l.item);
    else ins.push(l.item);
  }
  flush();
  // Drop the final synthetic newline.
  const last = chunks[chunks.length - 1];
  if (last && last.op === "equal" && last.text.endsWith("\n")) {
    last.text = last.text.slice(0, -1);
    if (!last.text) chunks.pop();
  }
  return chunks;
}

export async function comparePdfText(a: PdfBytes, b: PdfBytes, opts: { passwordA?: string; passwordB?: string } = {}): Promise<TextDiffChunk[]> {
  const [pa, pb] = await Promise.all([
    extractText(a, opts.passwordA !== undefined ? { password: opts.passwordA } : {}),
    extractText(b, opts.passwordB !== undefined ? { password: opts.passwordB } : {}),
  ]);
  const text = (pages: { text: string }[]) => pages.map((p) => p.text.trim()).join("\n\n");
  return diffText(text(pa), text(pb));
}
