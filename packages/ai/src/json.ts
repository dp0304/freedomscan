import { z } from "zod";

/**
 * JSON from models. Small local models wrap it in prose, forget commas, put raw line breaks and
 * unescaped quotes into strings, write LaTeX with single backslashes; and while an answer is still
 * arriving, half of it is missing. One forgiving reader handles all of that. `fitTo` then brings
 * the value into the shape of a zod schema, so that a task can rely on every field.
 */

export interface LooseJson {
  value: unknown;
  /** false: the text ended before the value did. */
  complete: boolean;
}

/**
 * LaTeX commands that begin like a JSON escape (\b \f \n \r \t \u): `"\frac"` is not a form feed.
 * The second list could also be a line break and a word ("\ne" in Italian): only inside `$…$`.
 */
const LATEX = /^(?:b(?:ar|eta|egin|igg?|inom|oldsymbol|mod|ullet|ecause|oxed)|f(?:rac|orall|lat|box)|n(?:eq|abla|mid|parallel|exists|cong|leq|geq)|r(?:ight|ho|angle|ceil|floor|ightarrow)|t(?:imes|heta|an|au|ag|ext|frac|riangle|herefore|ilde)|u(?:nderline|nderbrace|parrow|psilon|nion|plus))(?![a-z])/;
const LATEX_IN_MATH = /^(?:b(?:ot|ox)|n(?:e|u|ot|eg|i|warrow|earrow)|rm|t(?:o|op))(?![a-z])/;

const MAX_DEPTH = 60;

/** First JSON object or array in the text, read as far as it goes. Undefined when there is none. */
export function readJson(text: string): LooseJson | undefined {
  // Reasoning that some local servers leave in the answer.
  let from = 0;
  const thought = text.lastIndexOf("</think>");
  if (thought >= 0) from = thought + 8;
  else if (/^\s*<think>/.test(text)) return undefined;
  const fence = text.indexOf("```", from);
  const open = nextOpen(text, from);
  // "[1] Here is the JSON:" — a fenced block wins over brackets in the prose before it.
  if (fence >= 0 && (open < 0 || fence < open || text.charAt(open) === "[")) {
    const inside = nextOpen(text, fence);
    if (inside >= 0) return new Reader(text, inside).read();
  }
  if (open < 0) return undefined;
  const first = new Reader(text, open).read();
  if (text.charAt(open) === "[" && !(Array.isArray(first.value) && typeof first.value[0] === "object")) {
    const object = text.indexOf("{", open);
    if (object >= 0) return new Reader(text, object).read();
  }
  return first;
}

function nextOpen(text: string, from: number): number {
  for (let i = from; i < text.length; i++) if (text[i] === "{" || text[i] === "[") return i;
  return -1;
}

class Reader {
  private readonly s: string;
  private i: number;
  private cut = false;

  constructor(s: string, i: number) {
    this.s = s;
    this.i = i;
  }

  read(): LooseJson {
    const value = this.value(0);
    return { value, complete: !this.cut };
  }

  private skip(): void {
    while (this.i < this.s.length && /[\s\u00a0\ufeff]/.test(this.s[this.i]!)) this.i++;
  }

  private value(depth: number): unknown {
    this.skip();
    const c = this.s[this.i];
    if (c === undefined || depth > MAX_DEPTH) {
      this.cut = true;
      this.i = this.s.length;
      return undefined;
    }
    if (c === "{") return this.object(depth);
    if (c === "[") return this.array(depth);
    if (c === '"' || c === "'" || c === "“") return this.string(c === "“" ? "”" : c);
    return this.word();
  }

  private object(depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    this.i++;
    for (;;) {
      this.skip();
      while (this.s[this.i] === ",") {
        this.i++;
        this.skip();
      }
      const c = this.s[this.i];
      if (c === undefined) {
        this.cut = true;
        return out;
      }
      if (c === "}") {
        this.i++;
        return out;
      }
      // A stray closing bracket belongs to an outer list.
      if (c === "]") return out;
      const key = c === '"' || c === "'" || c === "“" ? this.string(c === "“" ? "”" : c) : this.bareKey();
      this.skip();
      if (this.cut) return out;
      if (this.s[this.i] === ":" || this.s[this.i] === "：") this.i++;
      else if (key === "") {
        this.i++;
        continue;
      }
      const value = this.value(depth + 1);
      if (value !== undefined && key !== "__proto__") out[key] = value;
      if (this.cut) return out;
    }
  }

  private array(depth: number): unknown[] {
    const out: unknown[] = [];
    this.i++;
    for (;;) {
      this.skip();
      while (this.s[this.i] === ",") {
        this.i++;
        this.skip();
      }
      const c = this.s[this.i];
      if (c === undefined) {
        this.cut = true;
        return out;
      }
      if (c === "]") {
        this.i++;
        return out;
      }
      if (c === "}") return out;
      const at = this.i;
      const value = this.value(depth + 1);
      if (value !== undefined) out.push(value);
      if (this.cut) return out;
      if (this.i === at) this.i++;
    }
  }

  private bareKey(): string {
    const from = this.i;
    while (this.i < this.s.length && !/[\s:,{}[\]"]/.test(this.s[this.i]!)) this.i++;
    if (this.i >= this.s.length) this.cut = true;
    return this.s.slice(from, this.i);
  }

  /** true, 12.5, null… or text without quotes, up to the end of the item. */
  private word(): unknown {
    const from = this.i;
    while (this.i < this.s.length && !/[,}\]\n]/.test(this.s[this.i]!)) this.i++;
    const w = this.s.slice(from, this.i).trim();
    if (this.i >= this.s.length) {
      // "tru", "12": there may be more to come.
      this.cut = true;
      return undefined;
    }
    if (/^(true|True)$/.test(w)) return true;
    if (/^(false|False)$/.test(w)) return false;
    if (/^(null|None|undefined|NaN)$/.test(w) || w === "") return null;
    return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(w) ? Number(w) : w;
  }

  private string(quote: string): string {
    let out = "";
    let from = ++this.i;
    for (;;) {
      const c = this.s[this.i];
      if (c === undefined) {
        this.cut = true;
        return out + this.s.slice(from);
      }
      if (c === quote && this.closes()) {
        out += this.s.slice(from, this.i);
        this.i++;
        return out;
      }
      if (c === "\\") {
        out += this.s.slice(from, this.i);
        const e = this.escape(out);
        if (e === undefined) {
          this.cut = true;
          return out;
        }
        out += e;
        from = this.i;
        continue;
      }
      this.i++;
    }
  }

  /** Is this quote the end of the string, or one that should have been escaped? */
  private closes(): boolean {
    let j = this.i + 1;
    while (j < this.s.length && /\s/.test(this.s[j]!)) j++;
    const next = this.s[j];
    if (next === undefined || next === "}" || next === "]" || next === ":" || next === "：") return true;
    if (next === '"') return this.s.slice(this.i + 1, j).includes("\n"); // a missing comma at the end of a line
    if (next !== ",") return false;
    j++;
    while (j < this.s.length && /\s/.test(this.s[j]!)) j++;
    const after = this.s[j];
    return after === undefined || /["'“{[\]}\d-]/.test(after) || /^(?:(?:true|false|null)\b|[A-Za-z_]\w*\s*:)/.test(this.s.slice(j, j + 40));
  }

  /** At a backslash. Undefined when the text ends inside the escape. */
  private escape(before: string): string | undefined {
    const c = this.s[this.i + 1];
    if (c === undefined) return undefined;
    const rest = this.s.slice(this.i + 1, this.i + 16);
    if (/[a-zA-Z]/.test(c)) {
      const latex = LATEX.test(rest) || (LATEX_IN_MATH.test(rest) && before.split("$").length % 2 === 0);
      if (latex || !/[bfnrtu]/.test(c)) {
        // Not a JSON escape: a LaTeX command with one backslash.
        this.i += 2;
        return `\\${c}`;
      }
    }
    if (c === "u") {
      const hex = /^u([0-9a-fA-F]{4})/.exec(rest);
      if (!hex) {
        if (rest.length < 5) return undefined;
        this.i += 2;
        return "\\u";
      }
      this.i += 6;
      return String.fromCharCode(parseInt(hex[1]!, 16));
    }
    this.i += 2;
    const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "", f: "", '"': '"', "\\": "\\", "/": "/", "'": "'" };
    // "\(" and "\{" are LaTeX too.
    return simple[c] ?? `\\${c}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------------------------

/** The part of JSON Schema that our own schemas use. */
export interface Shape {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, Shape>;
  items?: Shape;
  anyOf?: Shape[];
  [other: string]: unknown;
}

const shapes = new WeakMap<object, Shape>();

/** Zod limits integers to what a double can hold; Anthropic refuses a schema with limits. */
const LEFT_OUT: ReadonlySet<string> = new Set(["$schema", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"]);

function simplify(node: unknown, names = false): unknown {
  if (Array.isArray(node)) return node.map((n) => simplify(n));
  if (!node || typeof node !== "object") return node;
  // Under "properties" the keys are our own field names, not keywords.
  return Object.fromEntries(Object.entries(node).flatMap(([k, v]) => (!names && LEFT_OUT.has(k) ? [] : [[k, simplify(v, !names && k === "properties")]])));
}

/** JSON Schema of a zod schema, with only what every provider accepts. */
export function shapeOf(schema: z.ZodType): Shape {
  let shape = shapes.get(schema);
  if (!shape) {
    shape = simplify(z.toJSONSchema(schema)) as Shape;
    shapes.set(schema, shape);
  }
  return shape;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Does the value hold anything that was asked for? `fitTo` fills what is missing, so `{"ok":true}` in place of
 * `{"edits":[…]}` would become "no mistakes found". Wrappers are looked through as in `fitTo`.
 */
export function speaksOf(shape: Shape, value: unknown): boolean {
  if (shape.type !== "object") return true;
  const props = Object.values(shape.properties ?? {});
  if (props.length === 0) return true;
  if (Array.isArray(value)) {
    const list = props.find((p) => p.type === "array");
    return !!list && (value.length === 0 || value.some((v) => speaksOf(list.items ?? {}, v)));
  }
  if (!isObject(value)) return typeof value === "string" && props.some((p) => p.type === "string");
  if (Object.keys(shape.properties!).some((n) => n in value)) return true;
  const inner = Object.values(value);
  return inner.length === 1 && typeof inner[0] === "object" && inner[0] !== null && speaksOf(shape, inner[0]);
}

/** Bring any value into the shape: missing fields are filled, "3" becomes 3, one item becomes a list. */
export function fitTo(shape: Shape, value: unknown): unknown {
  if (shape.anyOf) {
    const nullable = shape.anyOf.some((s) => s.type === "null");
    const other = shape.anyOf.find((s) => s.type !== "null") ?? {};
    // An empty text can be an answer ("delete this"), a missing one never is.
    if (nullable && (value === null || value === undefined || value === "null" || (value === "" && other.type !== "string"))) return null;
    return fitTo(other, value);
  }
  if (shape.enum) {
    const wanted = String(value ?? "").trim().toLowerCase();
    return shape.enum.find((e) => String(e).toLowerCase() === wanted) ?? shape.enum[shape.enum.length - 1];
  }
  switch (shape.type) {
    case "object": {
      const props = shape.properties ?? {};
      const names = Object.keys(props);
      let source: Record<string, unknown> = isObject(value) ? value : {};
      if (!isObject(value)) {
        // The list without its wrapper, or the text without its field.
        const target = names.find((n) => props[n]!.type === (Array.isArray(value) ? "array" : "string"));
        if (target && value !== undefined && value !== null) source = { [target]: value };
      } else if (names.length > 0 && !names.some((n) => n in value)) {
        // {"result": {…}}: one wrapper too many.
        const inner = Object.values(value);
        if (inner.length === 1 && isObject(inner[0])) source = inner[0];
        else if (inner.length === 1 && Array.isArray(inner[0])) return fitTo(shape, inner[0]);
      }
      const out: Record<string, unknown> = {};
      for (const n of names) out[n] = fitTo(props[n]!, source[n]);
      return out;
    }
    case "array": {
      const list = Array.isArray(value) ? value : value === undefined || value === null || value === "" ? [] : [value];
      return list.filter((v) => v !== null && v !== undefined).map((v) => fitTo(shape.items ?? {}, v));
    }
    case "string":
      if (typeof value === "string") return value;
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      if (Array.isArray(value)) return value.filter((v) => typeof v === "string" || typeof v === "number").join("\n");
      return "";
    case "number":
    case "integer": {
      const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? "").replace(/[^\d.eE+-]/g, ""));
      return Number.isFinite(n) ? (shape.type === "integer" ? Math.round(n) : n) : 0;
    }
    case "boolean":
      return value === true || value === "true" || value === 1;
    default:
      return value;
  }
}
