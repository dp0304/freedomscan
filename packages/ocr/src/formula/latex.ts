/**
 * LaTeX as a network writes it → LaTeX as people write it, which can always be drawn:
 *
 *   x = { \frac { - b \pm { \sqrt { b ^ { 2 } - 4 a c } } } { 2 a } }   →   x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}
 *
 * The text is read into a tree and written again from there, so brackets and environments that were
 * left open are closed, stray ones are gone, and every command has its arguments. Nothing is guessed:
 * signs stay as they were read.
 */

import { SIGNS } from "./signs.ts";

type Node =
  /** A character or a command without arguments. */
  | { k: "sign"; t: string }
  | { k: "call"; t: string; opt?: Node[]; args: Node[][] }
  | { k: "group"; body: Node[] }
  | { k: "script"; base: Node | null; sub: Node[] | null; sup: Node[] | null; primes: number }
  /** `\left( … \right)`; a dot is no bracket. */
  | { k: "fence"; left: string; right: string; body: Node[] }
  | { k: "table"; env: string; cols: string; rows: Node[][][] };

const words = (s: string): string[] => s.split(" ");
const commands = (s: string): string[] => words(s).map((w) => `\\${w}`);

/** Commands and how many arguments they take. */
const ARGS = new Map<string, number>([
  ...commands("sqrt hat bar tilde vec dot ddot dddot ddddot acute grave breve check mathring widehat widetilde widecheck overline underline underbar overbrace underbrace overbracket underbracket overleftarrow overrightarrow overleftrightarrow underleftarrow underrightarrow underleftrightarrow overrightharpoon overleftharpoon mathrm mathbf mathit mathsf mathtt mathbb mathcal mathscr mathfrak mathnormal mathsfit boldsymbol bm pmb operatorname operatorname* mathop mathrel mathbin mathord mathopen mathclose mathinner mathpunct phantom hphantom vphantom smash llap rlap boxed pmod mod textcircled xrightarrow xleftarrow xlongequal xLeftrightarrow xRightarrow xLeftarrow xleftrightarrow text textrm textbf textit textsf texttt textup textmd textnormal emph mbox H v u r ' ` ^ \" = . c d").map((c): [string, number] => [c, 1]),
  ...commands("frac dfrac tfrac cfrac binom dbinom tbinom stackrel overset underset").map((c): [string, number] => [c, 2]),
  // Four sizes of the same thing; the first is the large one.
  ["\\mathchoice", 4],
]);
/** Commands that take `[…]` before their arguments. */
const OPTIONAL = new Set(commands("sqrt xrightarrow xleftarrow xlongequal xLeftrightarrow xRightarrow xLeftarrow xleftrightarrow cfrac"));

/** Switches that hold until the group ends, and the command that says the same. */
const FONT_SWITCH: Record<string, string> = { "\\bf": "\\mathbf", "\\rm": "\\mathrm", "\\cal": "\\mathcal", "\\sf": "\\mathsf", "\\tt": "\\mathtt", "\\it": "\\mathit", "\\Bbb": "\\mathbb", "\\frak": "\\mathfrak", "\\boldmath": "\\boldsymbol" };
/** Only about size and place, or nothing a formula can show. */
const SILENT = new Set(commands("displaystyle textstyle scriptstyle scriptscriptstyle tiny scriptsize footnotesize small normalsize large Large LARGE huge Huge limits nolimits nonumber notag mathstrut strut relax allowbreak nobreak expandafter begingroup endgroup hfill hfil hline null empty / - ( ) [ ] *"));
/** What follows belongs to them and says nothing: `\kern 1em`, `\verb|x|`. */
const DROPPED = new Set(commands("color kern rule raisebox hskip mkern mskip hspace vspace verb label tag ref eqref"));
const INFIX = new Set(commands("atop over choose brace brack"));
const SIZED = /^\\(?:big|Big|bigg|Bigg)[lrm]?$/;
const TEXT = new Set(commands("text textrm textbf textit textsf texttt textup textmd textnormal emph mbox"));
/** Letters and signs that LaTeX knows in text only. */
const TEXT_SIGN = new Set(commands("ss ae AE oe OE o O aa AA i j textbar textdegree textless textgreater textunderscore textregistered textemdash textendash textbackslash textquoteright textquoteleft textasciitilde textasciicircum textdollar textbraceleft textbraceright copyright th"));
/** Accents of text; in a formula these are the same. */
const ACCENT: Record<string, string> = { "\\'": "\\acute", "\\`": "\\grave", "\\^": "\\hat", '\\"': "\\ddot", "\\=": "\\bar", "\\.": "\\dot", "\\u": "\\breve", "\\v": "\\check", "\\r": "\\mathring" };
const RENAMED: Record<string, string> = {
  "\\And": "\\&", "\\space": "\\ ", "\\nobreakspace": "\\ ", "~": "\\ ", "\\thinspace": "\\,", "\\medspace": "\\:", "\\thickspace": "\\;", "\\enskip": "\\enspace", "\\negmedspace": "\\!", "\\negthinspace": "\\!", "\\negthickspace": "\\!", "\\newline": "\\\\", "\\cr": "\\\\", "\\bgroup": "{", "\\egroup": "}",
  "\\ast": "*", "\\vert": "|", "\\Vert": "\\|", "\\lbrace": "\\{", "\\rbrace": "\\}", "\\lbrack": "[", "\\rbrack": "]", "\\dag": "\\dagger", "\\ddag": "\\ddagger", "\\owns": "\\ni", "\\mathellipsis": "\\ldots", "\\rq": "'", "\\lq": "`", "\\operatornamewithlimits": "\\operatorname*", "\\bm": "\\boldsymbol", "\\pmb": "\\boldsymbol", "\\textsuperscript": "\\text",
  "\\rarr": "\\to", "\\larr": "\\leftarrow", "\\harr": "\\leftrightarrow", "\\darr": "\\downarrow", "\\uarr": "\\uparrow", "\\Rarr": "\\Rightarrow", "\\Larr": "\\Leftarrow", "\\Harr": "\\Leftrightarrow", "\\Darr": "\\Downarrow", "\\infin": "\\infty", "\\empty": "\\emptyset",
  "\\left<": "\\langle", "#": "\\#", $: "\\$", "%": "\\%", "\ufffd": "",
};
const DELIMITERS = new Set([..."()[]|/<>.", ...commands("{ } | langle rangle lvert rvert lVert rVert lfloor rfloor lceil rceil lgroup rgroup lmoustache rmoustache ulcorner urcorner llcorner lrcorner backslash uparrow downarrow updownarrow Uparrow Downarrow Updownarrow")]);
const FUNCTIONS = new Set(words("sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan log ln lg exp lim max min sup inf det dim ker deg gcd arg hom Pr limsup liminf"));
const SPACE = new Set([...commands(", : ; ! quad qquad enspace"), "\\ "]);

const TOKEN = /\\(?:begin|end)\s*\{\s*[a-zA-Z]+\s*\*?\s*\}|\\operatorname\s*\*|\\[a-zA-Z]+|\\[^a-zA-Z]|\S/gu;

const GRAMMAR = new Set(commands("left right middle not substack root of begin end prime"));
const known = (t: string): boolean => SIGNS.has(t) || ARGS.has(t) || GRAMMAR.has(t) || SILENT.has(t) || DROPPED.has(t) || INFIX.has(t) || TEXT_SIGN.has(t) || DELIMITERS.has(t) || SPACE.has(t) || SIZED.test(t) || t in FONT_SWITCH || t in ACCENT || t in RENAMED;
/** `\pix` is `\pi x`. What no command begins with is left out. */
function command(t: string): string[] {
  if (!/^\\[a-zA-Z]+$/.test(t) || known(t)) return [t];
  for (let n = t.length - 1; n > 2; n--) if (known(t.slice(0, n))) return [t.slice(0, n), ...t.slice(n)];
  return [];
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

type Stop = (t: string) => boolean;
const never: Stop = () => false;

class Reader {
  private at = 0;
  private readonly t: string[];
  constructor(tex: string) {
    this.t = (tex.replace(/\p{Cc}/gu, " ").match(TOKEN) ?? [])
      .flatMap((s) => command(s.length > 2 ? s.replace(/\s+/g, "") : s))
      .map((t) => RENAMED[t] ?? t)
      .filter((t) => t !== "" && t !== "\\");
  }

  /** Lines and their cells; `end`: what closes them. */
  rows(end: Stop): Node[][][] {
    const out: Node[][][] = [[]];
    const stop: Stop = (t) => t === "&" || t === "\\\\" || end(t);
    for (;;) {
      out[out.length - 1]!.push(this.list(stop));
      const t = this.t[this.at];
      if (t === "&") this.at++;
      else if (t === "\\\\") {
        this.at++;
        out.push([]);
      } else return out;
    }
  }

  list(stop: Stop): Node[] {
    let out: Node[] = [];
    while (this.at < this.t.length) {
      const t = this.t[this.at]!;
      if (stop(t)) break;
      this.at++;
      if (t === "}" || t === "&" || t === "\\\\" || t === "\\of" || SILENT.has(t) || /^\\(?:end|begin$)/.test(t)) continue;
      if (t === "^" || t === "_" || t === "'" || t === "\\prime") this.script(out, t, stop);
      else if (FONT_SWITCH[t]) {
        const rest = this.list(stop);
        if (rest.length > 0) out.push({ k: "call", t: FONT_SWITCH[t]!, args: [rest] });
      } else if (INFIX.has(t)) {
        out = [infix(t, out, this.list((s) => stop(s) || INFIX.has(s)))];
      } else {
        const node = this.node(t, stop);
        if (node) out.push(node);
      }
    }
    return out;
  }

  private script(out: Node[], t: string, stop: Stop): void {
    // `x^\prime` without braces is `x'`.
    if (t === "^" && this.t[this.at] === "\\prime") t = this.t[this.at++]!;
    const last = out[out.length - 1];
    const open = last?.k === "script" ? last : null;
    // A space or an operator can carry nothing: it goes to an empty base, as in ^{14}C.
    const node = open ?? { k: "script" as const, base: last && !(last.k === "sign" && SPACE.has(last.t)) ? last : null, sub: null, sup: null, primes: 0 };
    if (t === "'" || t === "\\prime") node.primes++;
    else {
      const body = this.argument(stop);
      if (body.length === 0) return;
      const primes = t === "^" ? body.filter((n) => n.k === "script" && n.base === null && !n.sub && !n.sup).reduce((n, p) => n + (p as { primes: number }).primes, 0) : 0;
      const rest = primes > 0 ? body.filter((n) => !(n.k === "script" && n.base === null && !n.sub && !n.sup)) : body;
      node.primes += primes;
      // Written twice, x^a^b: LaTeX would refuse it.
      if (rest.length > 0) {
        if (t === "^") node.sup = [...(node.sup ?? []), ...rest];
        else node.sub = [...(node.sub ?? []), ...rest];
      }
    }
    if (open) return;
    if (node.base) out.pop();
    out.push(node);
  }

  /** What stands in braces, or the next sign. */
  private argument(stop: Stop): Node[] {
    const t = this.t[this.at];
    if (t === undefined || stop(t) || t === "}" || t === "&" || t === "\\\\" || t.startsWith("\\end{") || t === "\\right") return [];
    this.at++;
    if (t === "{") return this.braces();
    if (t === "^" || t === "_") return this.argument(stop);
    if (t === "\\prime" || t === "'") return [{ k: "script", base: null, sub: null, sup: null, primes: 1 }];
    if (SILENT.has(t) || t === "\\of") return this.argument(stop);
    const node = this.node(t, stop);
    return node ? [node] : [];
  }

  private braces(): Node[] {
    const body = this.list((t) => t === "}");
    if (this.t[this.at] === "}") this.at++;
    return body;
  }

  private delimiter(): string | null {
    const t = this.t[this.at];
    if (t === undefined || !DELIMITERS.has(t)) return null;
    this.at++;
    return t === "<" ? "\\langle" : t === ">" ? "\\rangle" : t;
  }

  private node(t: string, stop: Stop): Node | null {
    if (t === "{") return { k: "group", body: this.braces() };
    if (t.startsWith("\\begin{")) return this.table(t.slice(7, -1));
    if (t === "\\left") {
      const left = this.delimiter();
      if (left === null) return null;
      const body = this.list((s) => s === "\\right" || s === "}" || stop(s));
      let right = ".";
      if (this.t[this.at] === "\\right") {
        this.at++;
        right = this.delimiter() ?? ".";
      }
      return { k: "fence", left, right, body };
    }
    if (t === "\\right" || t === "\\middle" || SIZED.test(t)) {
      const d = this.delimiter();
      // Without its partner or its size a bracket is still a bracket.
      return d === null || d === "." ? null : { k: "sign", t: d };
    }
    if (DROPPED.has(t)) {
      if (this.t[this.at] === "{") this.argument(stop);
      return null;
    }
    if (t === "\\not") {
      const [next] = this.argument(stop);
      return next && next.k === "sign" && !SPACE.has(next.t) ? { k: "call", t: "\\not", args: [[next]] } : (next ?? null);
    }
    if (t === "\\root") {
      // As TeX has it: \root 3 \of {x}.
      const nth = this.list((s) => s === "\\of" || s === "}" || stop(s));
      if (this.t[this.at] !== "\\of") return { k: "call", t: "\\sqrt", args: [nth] };
      this.at++;
      return { k: "call", t: "\\sqrt", ...(nth.length > 0 ? { opt: nth } : {}), args: [this.argument(stop)] };
    }
    if (t === "\\substack") {
      const rows = this.t[this.at] === "{" ? (this.at++, this.rows((s) => s === "}")) : [[this.argument(stop)]];
      if (this.t[this.at] === "}") this.at++;
      return { k: "table", env: "substack", cols: "", rows };
    }
    const n = ARGS.get(t);
    if (n === undefined) return TEXT_SIGN.has(t) ? { k: "call", t: "\\text", args: [[{ k: "sign", t }]] } : { k: "sign", t };
    let opt: Node[] | undefined;
    if (OPTIONAL.has(t) && this.t[this.at] === "[") {
      this.at++;
      opt = this.list((s) => s === "]" || s === "}" || stop(s));
      if (this.t[this.at] === "]") this.at++;
    }
    const args = Array.from({ length: n }, () => this.argument(stop));
    if (t === "\\mathchoice") return { k: "group", body: args[0]! };
    const name = ACCENT[t] ?? t;
    // An accent or a font on nothing.
    if (n === 1 && args[0]!.length === 0 && !opt && !name.startsWith("\\x")) return null;
    if (name === "\\c" || name === "\\d" || name === "\\H") return { k: "group", body: args[0]! };
    return { k: "call", t: name, ...(opt && opt.length > 0 && name !== "\\cfrac" ? { opt } : {}), args };
  }

  private table(env: string): Node {
    let cols = "";
    if (env.startsWith("array") || env === "darray" || env === "subarray") {
      if (this.t[this.at] === "{") {
        this.at++;
        for (let depth = 1; this.at < this.t.length; this.at++) {
          const t = this.t[this.at]!;
          depth += t === "{" ? 1 : t === "}" ? -1 : 0;
          if (depth === 0) break;
          if (/^[lcr|]$/.test(t)) cols += t;
        }
        this.at++;
      }
    } else if (/^(?:align|gather|alignat|split|eqnarray|multline)/.test(env)) env = env.startsWith("gather") || env.startsWith("multline") ? "gathered" : "aligned";
    const rows = this.rows((t) => t.startsWith("\\end{"));
    if (this.at < this.t.length) this.at++;
    return { k: "table", env, cols, rows };
  }
}

function infix(t: string, above: Node[], below: Node[]): Node {
  if (t === "\\over") return { k: "call", t: "\\frac", args: [above, below] };
  if (t === "\\choose") return { k: "call", t: "\\binom", args: [above, below] };
  const rows: Node = { k: "table", env: t === "\\atop" ? "substack" : "matrix", cols: "", rows: [[above], [below]] };
  return t === "\\atop" ? rows : { k: "fence", left: t === "\\brace" ? "\\{" : "[", right: t === "\\brace" ? "\\}" : "]", body: [rows] };
}

// ---------------------------------------------------------------------------------------------
// Making it simple
// ---------------------------------------------------------------------------------------------

const THIN = new Set([...commands(", : ; !"), "\\ "]);
const RELATION = new Set([..."=<>", ...commands("le ge ne leq geq neq approx equiv sim simeq cong propto to rightarrow leftarrow Rightarrow Leftrightarrow mapsto in notin subset subseteq")]);
const OPERATOR = new Set([..."+-*", ...commands("pm mp times div cdot")]);
const relation = (n: Node | undefined): boolean => n?.k === "sign" && RELATION.has(n.t);
/** LaTeX leaves the right room around these by itself. */
const roomy = (n: Node | undefined): boolean => n?.k === "sign" && (RELATION.has(n.t) || OPERATOR.has(n.t));
const thin = (n: Node | undefined): boolean => n?.k === "sign" && THIN.has(n.t);
const isSpace = (n: Node | undefined): boolean => n?.k === "sign" && SPACE.has(n.t);
const nothing = (list: readonly Node[]): boolean => list.every(isSpace);

/** Without braces that change nothing and spaces at the ends; `ends`: those stay, as in `\text{if }x`. */
function simple(list: readonly Node[], ends = false): Node[] {
  const out = list.flatMap((n): Node[] => {
    switch (n.k) {
      case "sign":
        return [n];
      case "group":
        return simple(n.body);
      case "fence":
        return [{ ...n, body: n.body.length === 1 && n.body[0]!.k === "table" ? [simpleTable(n.body[0]!)] : simple(n.body) }];
      case "table": {
        const t = simpleTable(n);
        // One line with gaps is no table, unless there are brackets around it: a row of a matrix.
        const line = t.rows.length === 1 && !t.cols.includes("|") && /^(?:array|darray|matrix|aligned|gathered)$/.test(t.env) ? t.rows[0]! : null;
        return line ? line.flatMap((c, i) => (i > 0 && t.env !== "aligned" && !roomy(c[0]) ? [{ k: "sign" as const, t: "\\quad" }, ...c] : c)) : [t];
      }
      case "script": {
        const base = n.base === null ? null : n.base.k === "group" ? simple(n.base.body) : simple([n.base]);
        const one: Node | null = base === null || base.length === 0 ? null : base.length === 1 && base[0]!.k !== "script" ? base[0]! : { k: "group", body: base };
        return [{ k: "script", base: one, sub: some(n.sub), sup: some(n.sup), primes: n.primes }];
      }
      case "call": {
        const args = n.args.map((a) => simple(a, n.t === "\\mathrm" || TEXT.has(n.t)));
        if (/^\\(?:operatorname|mathrm|mathop|text|textrm)$/.test(n.t)) {
          const name = letters(args[0]!.filter((x) => !isSpace(x)));
          if (FUNCTIONS.has(name)) return [{ k: "sign", t: `\\${name}` }];
          // \operatorname{\sin}, \mathop{\sum}: the wrapping says nothing.
          if (args[0]!.length === 1 && args[0]![0]!.k === "sign" && args[0]![0]!.t.length > 1 && n.t !== "\\mathrm" && n.t !== "\\text") return args[0]!;
        }
        // A face around another one: the inner one is what can be seen.
        if ((n.t === "\\mathrm" || n.t === "\\text") && args[0]!.length === 1 && args[0]![0]!.k === "call" && /^\\(?:math(?!op|rel|bin|ord)|bold)/.test(args[0]![0]!.t)) return args[0]!;
        if (n.t === "\\operatorname*" && FUNCTIONS.has(letters(args[0]!))) return [{ k: "sign", t: `\\${letters(args[0]!)}` }];
        return [{ ...n, ...(n.opt ? { opt: simple(n.opt) } : {}), args }];
      }
    }
  });
  if (ends) return out;
  const close = out.filter((n, i) => {
    if (!thin(n)) return true;
    let [a, b] = [i - 1, i + 1];
    while (thin(out[a])) a--;
    while (thin(out[b])) b++;
    return !roomy(out[a]) && !roomy(out[b]);
  });
  while (isSpace(close[close.length - 1])) close.pop();
  while (isSpace(close[0])) close.shift();
  return close;
}
const some = (list: Node[] | null): Node[] | null => {
  const s = list && simple(list);
  return s && s.length > 0 ? s : null;
};
const letters = (list: readonly Node[]): string => (list.every((n) => n.k === "sign" && n.t.length === 1) ? list.map((n) => (n as { t: string }).t).join("") : "");

function simpleTable(n: Extract<Node, { k: "table" }>): Extract<Node, { k: "table" }> {
  const rows = n.rows.map((r) => r.map((c) => simple(c)));
  while (rows.length > 1 && rows[rows.length - 1]!.every(nothing)) rows.pop();
  while (rows.length > 1 && rows[0]!.every(nothing)) rows.shift();
  // Columns behind the last one that has something in it.
  const wide = Math.max(1, ...rows.map((r) => r.reduce((m, c, i) => (nothing(c) ? m : i + 1), 0)));
  return { ...n, rows: rows.map((r) => r.slice(0, wide)) };
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

/** Brackets around these have to grow. */
const TALL = new Set(commands("frac dfrac cfrac binom dbinom overbrace underbrace overset underset stackrel"));
const LARGE = new Set(commands("sum prod coprod int iint iiint oint oiint oiiint bigcup bigcap bigvee bigwedge bigoplus bigotimes bigodot biguplus bigsqcup"));
function tall(list: readonly Node[]): boolean {
  return list.some((n) => {
    switch (n.k) {
      case "sign":
        return LARGE.has(n.t);
      case "table":
        return true;
      case "call":
        return TALL.has(n.t) || n.args.some(tall);
      case "group":
      case "fence":
        return tall(n.body);
      case "script":
        return (n.base !== null && tall([n.base])) || [n.sub, n.sup].some((s) => s?.some((x) => x.k === "call" && TALL.has(x.t)));
    }
  });
}

/** Two pieces next to each other: `\pm` and `x` must not become `\pmx`. */
const glue = (a: string, b: string): string => (/\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b) ? `${a} ${b}` : a + b);
const write = (list: readonly Node[]): string => list.map(one).reduce(glue, "");
const braced = (list: readonly Node[] | undefined): string => `{${write(list ?? [])}}`;

function one(n: Node): string {
  switch (n.k) {
    case "sign":
      return n.t;
    case "group":
      return braced(n.body);
    case "fence":
      return fence(n);
    case "table":
      return table(n);
    case "script": {
      const [sub, sup] = [raised("_", n.sub), raised("^", n.sup)];
      // A prime is a power already. LaTeX adds another one right behind it, but not behind an index.
      return `${n.base === null ? "{}" : one(n.base)}${"'".repeat(n.primes)}${n.primes > 0 ? sup + sub : sub + sup}`;
    }
    case "call":
      return call(n);
  }
}
const raised = (mark: string, list: readonly Node[] | null): string => {
  if (!list) return "";
  const s = write(list);
  return mark + (/^[a-zA-Z0-9]$/.test(s) ? s : `{${s}}`);
};

function call(n: Extract<Node, { k: "call" }>): string {
  if (n.t === "\\not") return glue("\\not", write(n.args[0]!));
  // `\mathrm{if\ x}`: words with spaces between them are text.
  const words = n.t === "\\mathrm" && n.args[0]!.some((x) => x.k === "sign" && x.t === "\\ ") && n.args[0]!.some((x) => x.k === "sign" && /^[a-zA-Z]$/.test(x.t));
  if (words && n.args[0]!.every((x) => x.k === "sign" && (x.t.length === 1 || SPACE.has(x.t) || /^\\[%&#$_]$/.test(x.t)))) return call({ ...n, t: "\\text" });
  if (TEXT.has(n.t)) {
    // Signs of a formula cannot stand in text, but the letters can stand in a formula.
    const plain = n.args[0]!.every((x) => x.k === "sign" && (x.t.length === 1 || TEXT_SIGN.has(x.t) || SPACE.has(x.t) || /^\\[%&#$_]$/.test(x.t)));
    if (!plain) return `\\mathrm${braced(n.args[0])}`;
    const text = n.args[0]!.map((x) => (x as { t: string }).t).map((t) => (SPACE.has(t) ? (t === "\\!" ? "" : " ") : /^[\^_~\\]$/.test(t) ? "" : t));
    return `${n.t === "\\mbox" || n.t === "\\textrm" || n.t === "\\textnormal" || n.t === "\\textup" || n.t === "\\textmd" ? "\\text" : n.t}{${text.reduce(glue, "")}}`;
  }
  return n.t + (n.opt ? `[${bare(write(n.opt))}]` : "") + n.args.map((a) => braced(a)).join("");
}
/** A bracket inside `\sqrt[…]` would end it. */
const bare = (s: string): string => (s.includes("]") ? `{${s}}` : s);

const MATRIX: Record<string, string> = { "()": "pmatrix", "[]": "bmatrix", "||": "vmatrix", "\\|\\|": "Vmatrix", "\\{\\}": "Bmatrix", "\\lvert\\rvert": "vmatrix", "\\lVert\\rVert": "Vmatrix" };
const PAIRS = new Set(["()", "[]", "||", "\\{\\}", "\\|\\|", "\\langle\\rangle", "\\lfloor\\rfloor", "\\lceil\\rceil", "\\lvert\\rvert", "\\lVert\\rVert", "(]", "[)"]);

/** The rows of a brace with several lines behind it, as `cases` has them. Null: more than two columns. */
function listed({ env, cols, rows }: Extract<Node, { k: "table" }>): Node[][][] | null {
  if (cols.includes("|") || !/^(?:array|darray|matrix|aligned|gathered)$/.test(env)) return null;
  const cell = (r: Node[][], i: number): Node[] => r[i] ?? [];
  // `aligned` has nothing between a column and the next one, only between pairs of them.
  let out = env === "aligned" ? rows.map((r) => Array.from({ length: Math.ceil(r.length / 2) }, (_, i) => [...cell(r, 2 * i), ...cell(r, 2 * i + 1)])) : rows;
  // x+y & = & 3: one equation in three columns.
  for (let i = 1; i < Math.max(...out.map((r) => r.length)); i++) {
    const signs = out.map((r) => cell(r, i)).filter((c) => !nothing(c));
    if (signs.length === 0 || !signs.every((c) => relation(c[0]))) continue;
    const more = signs.every((c) => c.length === 1) ? 2 : 1;
    out = out.map((r) => [...r.slice(0, i - 1), r.slice(i - 1, i + more).flat(), ...r.slice(i + more)]);
    i--;
  }
  const full = Array.from({ length: Math.max(...out.map((r) => r.length)) }, (_, i) => out.some((r) => !nothing(cell(r, i))));
  if (full.filter(Boolean).length > 2) return null;
  return out.map((r) => full.flatMap((yes, i) => (yes ? [cell(r, i)] : []))).map((r) => (r.length > 1 && nothing(r[r.length - 1]!) ? r.slice(0, -1) : r));
}

function fence({ left, right, body }: Extract<Node, { k: "fence" }>): string {
  const [only] = body;
  if (body.length === 1 && only!.k === "table" && ((left === "\\{" && right === ".") || (left === "." && right === "\\}"))) {
    const rows = listed(only!);
    if (rows) return environment(right === "." ? "cases" : "rcases", rows);
  }
  if (body.length === 1 && only!.k === "table" && !only!.cols.includes("|") && /^(?:array|darray|matrix)$/.test(only!.env)) {
    const name = MATRIX[left + right];
    if (name) return environment(name, only!.rows);
  }
  if (left === "." && right === ".") return write(body);
  const inner = write(body);
  if (PAIRS.has(left + right) && !tall(body)) return glue(glue(left, inner), right);
  return `${glue(`\\left${left}`, inner)}\\right${right}`;
}

const environment = (name: string, rows: readonly Node[][][], cols = ""): string =>
  `\\begin{${name}}${cols}${rows.map((r) => r.map(write).join(" & ")).map((r, i) => (i > 0 ? opened(r) : r)).join(" \\\\ ")}\\end{${name}}`.replace(/(\\begin\{[a-zA-Z]+\*?\}(?:\{[lcr|]*\})?)(?=\S)/, "$1 ").replace(/(?<=\S)(\\end\{[a-zA-Z]+\*?\})$/, " $1");
/** A line that starts with a bracket would be read as the height of the line break before it. */
const opened = (row: string): string => (/^\s*[[*]/.test(row) ? `{}${row}` : row);

function table({ env, cols, rows }: Extract<Node, { k: "table" }>): string {
  if (env === "substack") return `\\substack{${rows.map((r) => write(r.flat())).map((r, i) => (i > 0 ? opened(r) : r)).join("\\\\")}}`;
  if (rows.length === 1 && rows[0]!.length === 1 && !cols.includes("|") && env !== "cases") return write(rows[0]![0]!);
  const n = Math.max(...rows.map((r) => r.length));
  if (/^(?:[pbvVB]?matrix|cases|rcases|aligned|gathered|smallmatrix)$/.test(env)) {
    if (/cases$/.test(env) && n > 2) return `\\left\\{${environment("array", rows, `{${"l".repeat(n)}}`)}\\right.`;
    if (env === "gathered" && n > 1) return environment("aligned", rows);
    return environment(env, rows);
  }
  // Lines of an equation that are aligned at their signs: people write them as `aligned`.
  if (/^\|?r?l(?:rl)*$/.test(cols) && n > 1 && rows.some((r) => r.length > 1 && /^(?:[=<>≈]|\\(?:le|ge|ne|leq|geq|neq|approx|equiv|sim|simeq|propto|to|rightarrow|Rightarrow|in)(?![a-zA-Z]))/.test(write(r[1]!)))) return environment("aligned", rows);
  const lines = cols.replace(/[^|lcr]/g, "");
  const given = lines.replace(/\|/g, "").length;
  return environment("array", rows, `{${given >= n ? lines : lines + (lines.at(-1) === "|" || lines === "" ? "c" : lines.at(-1)!).repeat(n - given)}}`);
}

// ---------------------------------------------------------------------------------------------
// Typefaces
// ---------------------------------------------------------------------------------------------

const FACE = /\\(?:mathrm|text|textrm|mathit|mathsf|mathtt|mathbf|boldsymbol|textbf|textit)\{([^{}]*)\}/g;
/** The same signs without their faces. */
const faceless = (tex: string, which: RegExp = FACE): string =>
  tex.replace(which, (_, inner: string, at: number) => {
    const s = inner.replace(/\\ /g, " ").trim().replace(/ +/g, "\\ ");
    const [before, after] = [tex.slice(0, at), tex.slice(at + _.length)];
    // x^2 with another power behind it needs its braces.
    if (/[\^_']/.test(s) && /^[\^_']/.test(after)) return `{${s}}`;
    return (/\\[a-zA-Z]+$/.test(before) && /^[a-zA-Z]/.test(s) ? " " : "") + s + (/\\[a-zA-Z]+$/.test(s) && /^[a-zA-Z]/.test(after) ? " " : "");
  });

/** Upright letters that mean something: units behind a number, substances; and words. */
const UNIT = /(?:\d|\\[,:; ])\s*\\(?:mathrm|text)\{ *(?:[mcdkn]m|[mk]g|m[Ll]|k?Hz|k?Pa|k[JWV]|m[VA]|min|(?:[kc]?m|k?g)\/[a-z]+)(?![a-zA-Z])|\\[,:; ]\s*\\(?:mathrm|text)\{ *[msghLNJWVACK](?![a-zA-Z(])/;
const SUBSTANCE = /[A-Z][a-z]?\}?_\{?\d|[A-Z][a-z][A-Z]|pH/;
const UPRIGHT = /\\(?:mathrm|text)\{([^{}]*)\}/g;

/**
 * A formula that was typed like any other text has upright letters because nobody made them slanted,
 * and to the network they look bold or not by chance: `2\mathrm{a}+3\mathrm{b}` is `2a+3b`. Where
 * some letters are slanted, the others are upright or bold for a reason and stay so.
 */
function typed(tex: string): string {
  const upright = Array.from(tex.matchAll(UPRIGHT), (m) => m[1]!.replace(/\\[a-zA-Z]+/g, ""));
  if (upright.some((s) => /[a-z]{3}/.test(s)) || /\\text\{[^{}]*[a-z]{2}/.test(tex) || UNIT.test(tex) || SUBSTANCE.test(tex)) return tex;
  const others = tex.replace(/\\(?:begin|end)\{[a-zA-Z]+\*?\}(?:\{[lcr|]*\})?|\\operatorname\*?\{[^{}]*\}/g, "").replace(FACE, "").replace(/\\[a-zA-Z]+/g, "");
  // Points and sides are capitals throughout: DE=CD.
  if (/[a-zA-Z]/.test(others) && /[a-z]/.test(others + upright.join(""))) return tex;
  // A vector has no third power, and two of them need a sign in between.
  const bold = !/[a-zA-Z]/.test(others) && /\\(?:mathbf|boldsymbol)\{(?:[a-z]\}(?:\^\{?\d|\\(?:mathbf|boldsymbol)\{[a-z]\})|[a-z]{2,}\})/.test(tex);
  return faceless(tex, bold ? FACE : UPRIGHT);
}

/** What can be seen of a formula, typefaces aside. Two readings of the same one often differ in those. */
export const signsOnly = (tex: string): string => faceless(faceless(tex));

function tidy(tex: string): string {
  const all = new Reader(tex).rows(never);
  const [first] = all;
  if (all.length === 1) return write(simple(first!.flat())).trim();
  return one(simpleTable({ k: "table", env: all.some((r) => r.length > 1) ? "aligned" : "gathered", cols: "", rows: all })).trim();
}

/** The full stop of Chinese and Japanese is a small circle at the foot of the line. A degree sign is not. */
const STOP = /(?:_\{\\circ\}|(?<![{^_])\\circ)$/;

/** Percent signs and fractions of one character (¼), as the network writes them down: nothing else has an index at a slash. */
const signsOfOnePiece = (tex: string): string =>
  tex
    .replace(/\\%_\{?0\}?|\^\{?[0o]\}?\/_\{?[0o]\}?|\d\/_\{?0\}?(?!\d)/g, "\\%")
    .replace(/(?<!\d)([1-9])\/_\{?([2-9])\}?(?!\d)/g, "\\frac{$1}{$2}");

/** The formula, tidy and complete; empty when there is nothing in it. */
export function cleanLatex(tex: string): string {
  const made = tidy(tex);
  const plain = signsOfOnePiece(typed(made).replace(STOP, ""));
  return plain === made ? made : tidy(plain);
}

/** Without the comma or full stop of the sentence it stood in. */
export const tidyTex = (tex: string): string =>
  tex
    .trim()
    .replace(/(?:(?<!\\)\\[,;:!\s]|[\s,;，。；、]|(?<!\\right|\\left)\.)+$/u, "")
    .trim();

/** As KaTeX takes it: a new line right before letters would be read as a command. */
export const shownTex = (tex: string): string => tex.replace(/\\\\(?=[a-zA-Z])/g, "\\\\ ");
