/**
 * ICU-lite message format (a strict subset of ICU MessageFormat 1):
 *
 *   Hello {name}                                     simple argument
 *   {count, plural, =0 {none} one {# page} other {# pages}}   plural (+ exact `=N`, `offset:N`)
 *   {kind, select, receipt {…} other {…}}             select
 *   {n, number} / {n, number, percent|integer}        number
 *   {d, date} / {d, date, short|medium|long}          date
 *
 * `#` inside a plural branch is the (offset-adjusted) number, formatted for the locale.
 * Quoting follows ICU's "apostrophe only quotes syntax" mode: `'{'` → `{`, `''` → `'`; any other
 * apostrophe is literal (our catalogs use the typographic ’ anyway).
 * Missing arguments render as `{name}` so they are easy to spot; `t()` never throws.
 */
import type { Locale } from "@freedomscan/schema";
import { formatDate, formatNumber } from "./format.ts";
import { pluralCategory } from "./plural.ts";

export type Params = Record<string, string | number>;

type Node =
  | { t: "text"; v: string }
  | { t: "arg"; name: string }
  | { t: "number"; name: string; style?: string }
  | { t: "date"; name: string; style?: string }
  | { t: "plural"; name: string; offset: number; exact: Map<number, Node[]>; cases: Map<string, Node[]> }
  | { t: "select"; name: string; cases: Map<string, Node[]> }
  | { t: "pound" };

export class MessageSyntaxError extends SyntaxError {
  readonly source: string;
  readonly offset: number;
  constructor(message: string, source: string, offset: number) {
    super(`${message} at ${offset} in "${source}"`);
    this.name = "MessageSyntaxError";
    this.source = source;
    this.offset = offset;
  }
}

const IDENT = /[A-Za-z0-9_]/;
const SELECTOR = /[A-Za-z0-9_\-]/;

class Parser {
  private i = 0;
  private readonly s: string;
  constructor(s: string) {
    this.s = s;
  }

  parse(): Node[] {
    const nodes = this.message(false, 0);
    if (this.i < this.s.length) this.fail("Unexpected }");
    return nodes;
  }

  private fail(msg: string): never {
    throw new MessageSyntaxError(msg, this.s, this.i);
  }

  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++;
  }

  private expect(ch: string): void {
    if (this.s[this.i] !== ch) this.fail(`Expected "${ch}"`);
    this.i++;
  }

  private ident(re: RegExp = IDENT): string {
    const start = this.i;
    while (this.i < this.s.length && re.test(this.s[this.i]!)) this.i++;
    return this.s.slice(start, this.i);
  }

  private message(inPlural: boolean, depth: number): Node[] {
    const nodes: Node[] = [];
    let text = "";
    const flush = () => {
      if (text) nodes.push({ t: "text", v: text });
      text = "";
    };
    while (this.i < this.s.length) {
      const c = this.s[this.i]!;
      if (c === "'") {
        const next = this.s[this.i + 1];
        if (next === "'") {
          text += "'";
          this.i += 2;
        } else if (next === "{" || next === "}" || (inPlural && next === "#")) {
          this.i++;
          while (this.i < this.s.length) {
            const d = this.s[this.i]!;
            if (d === "'") {
              if (this.s[this.i + 1] === "'") {
                text += "'";
                this.i += 2;
                continue;
              }
              this.i++;
              break;
            }
            text += d;
            this.i++;
          }
        } else {
          text += c;
          this.i++;
        }
        continue;
      }
      if (c === "{") {
        flush();
        nodes.push(this.argument(inPlural, depth));
        continue;
      }
      if (c === "}") {
        if (depth === 0) this.fail("Unmatched }");
        break;
      }
      if (c === "#" && inPlural) {
        flush();
        nodes.push({ t: "pound" });
        this.i++;
        continue;
      }
      text += c;
      this.i++;
    }
    flush();
    return nodes;
  }

  private argument(inPlural: boolean, depth: number): Node {
    this.expect("{");
    this.ws();
    const name = this.ident();
    if (!name) this.fail("Expected argument name");
    this.ws();
    if (this.s[this.i] === "}") {
      this.i++;
      return { t: "arg", name };
    }
    this.expect(",");
    this.ws();
    const type = this.ident();
    this.ws();
    if (type === "number" || type === "date") {
      let style: string | undefined;
      if (this.s[this.i] === ",") {
        this.i++;
        this.ws();
        style = this.ident();
        this.ws();
      }
      this.expect("}");
      return type === "number" ? { t: "number", name, style } : { t: "date", name, style };
    }
    if (type !== "plural" && type !== "select") this.fail(`Unsupported argument type "${type}"`);
    this.expect(",");
    this.ws();
    let offset = 0;
    if (type === "plural" && this.s.startsWith("offset:", this.i)) {
      this.i += "offset:".length;
      this.ws();
      const digits = this.ident(/[0-9]/);
      if (!digits) this.fail("Expected offset value");
      offset = Number(digits);
      this.ws();
    }
    const exact = new Map<number, Node[]>();
    const cases = new Map<string, Node[]>();
    while (this.s[this.i] !== "}") {
      if (this.i >= this.s.length) this.fail("Unterminated plural/select");
      let selector: string;
      if (type === "plural" && this.s[this.i] === "=") {
        this.i++;
        selector = `=${this.ident(/[0-9.\-]/)}`;
        if (selector === "=") this.fail("Expected number after =");
      } else {
        selector = this.ident(SELECTOR);
        if (!selector) this.fail("Expected selector");
      }
      this.ws();
      this.expect("{");
      const body = this.message(type === "plural" || inPlural, depth + 1);
      this.expect("}");
      if (selector.startsWith("=")) exact.set(Number(selector.slice(1)), body);
      else cases.set(selector, body);
      this.ws();
    }
    this.i++;
    if (!cases.has("other")) this.fail(`${type} needs an "other" case`);
    return type === "plural" ? { t: "plural", name, offset, exact, cases } : { t: "select", name, cases };
  }
}

const CACHE = new Map<string, Node[]>();
const CACHE_LIMIT = 5000;

function compile(message: string): Node[] {
  let ast = CACHE.get(message);
  if (!ast) {
    ast = new Parser(message).parse();
    if (CACHE.size >= CACHE_LIMIT) CACHE.clear();
    CACHE.set(message, ast);
  }
  return ast;
}

/** Throws MessageSyntaxError for malformed messages (used by tests/tooling). */
export function parseMessage(message: string): void {
  compile(message);
}

interface Ctx {
  locale: Locale;
  params: Params | undefined;
  pound?: { value: number; name: string };
}

function render(nodes: Node[], ctx: Ctx): string {
  let out = "";
  for (const node of nodes) {
    switch (node.t) {
      case "text":
        out += node.v;
        break;
      case "arg": {
        const v = ctx.params?.[node.name];
        out += v === undefined ? `{${node.name}}` : typeof v === "number" ? formatNumber(v, ctx.locale) : v;
        break;
      }
      case "number": {
        const v = ctx.params?.[node.name];
        const n = typeof v === "number" ? v : Number(v);
        if (v === undefined || Number.isNaN(n)) out += `{${node.name}}`;
        else if (node.style === "percent") out += formatNumber(n, ctx.locale, { style: "percent" });
        else if (node.style === "integer") out += formatNumber(n, ctx.locale, { maximumFractionDigits: 0 });
        else out += formatNumber(n, ctx.locale);
        break;
      }
      case "date": {
        const v = ctx.params?.[node.name];
        const style = node.style === "medium" || node.style === "long" ? node.style : "short";
        out += v === undefined ? `{${node.name}}` : formatDate(typeof v === "number" ? new Date(v) : v, ctx.locale, { style });
        break;
      }
      case "plural": {
        const raw = ctx.params?.[node.name];
        const n = typeof raw === "number" ? raw : raw === undefined ? Number.NaN : Number(raw);
        const value = n - node.offset;
        const body =
          node.exact.get(n) ?? node.cases.get(pluralCategory(ctx.locale, value)) ?? node.cases.get("other")!;
        out += render(body, { ...ctx, pound: { value, name: node.name } });
        break;
      }
      case "select": {
        const raw = ctx.params?.[node.name];
        const body = (raw !== undefined && node.cases.get(String(raw))) || node.cases.get("other")!;
        out += render(body, ctx);
        break;
      }
      case "pound":
        if (!ctx.pound) out += "#";
        else out += Number.isFinite(ctx.pound.value) ? formatNumber(ctx.pound.value, ctx.locale) : `{${ctx.pound.name}}`;
        break;
    }
  }
  return out;
}

/** Formats one message. Malformed messages are returned verbatim instead of throwing. */
export function formatMessage(message: string, locale: Locale, params?: Params): string {
  if (!message.includes("{") && !message.includes("'") && !message.includes("#")) return message;
  try {
    return render(compile(message), { locale, params });
  } catch {
    return message;
  }
}

/** Argument names used by a message (for placeholder-consistency checks across locales). */
export function messageArguments(message: string): string[] {
  const names = new Set<string>();
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      if (n.t === "arg" || n.t === "number" || n.t === "date") names.add(n.name);
      else if (n.t === "plural" || n.t === "select") {
        names.add(n.name);
        for (const body of n.cases.values()) walk(body);
        if (n.t === "plural") for (const body of n.exact.values()) walk(body);
      }
    }
  };
  walk(compile(message));
  return [...names].sort();
}
