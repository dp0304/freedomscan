/**
 * Minimal namespace-aware XML parser for WebDAV multistatus and S3 ListBucketResult responses.
 * DOMParser is not available on React Native or Node, so we ship our own (~150 lines).
 *
 * Supports elements, attributes, text, CDATA, comments, processing instructions and a skipped
 * DOCTYPE. Only the five predefined entities and numeric character references are expanded — no
 * DTD processing, so entity-expansion attacks are impossible. Tolerant of unbalanced end tags.
 */

export interface XmlElement {
  /** Qualified name as written, e.g. "d:href". */
  name: string;
  /** Local name, e.g. "href". */
  local: string;
  /** Resolved namespace URI ("" when none), e.g. "DAV:". */
  ns: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** Decoded character data directly inside this element (not including children). */
  text: string;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, ref: string) => {
    if (ref[0] === "#") {
      const cp = ref[1] === "x" || ref[1] === "X" ? Number.parseInt(ref.slice(2), 16) : Number.parseInt(ref.slice(1), 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : whole;
    }
    return ENTITIES[ref] ?? whole;
  });
}

export function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export class XmlParseError extends Error {
  override readonly name = "XmlParseError";
}

interface Frame {
  el: XmlElement;
  scope: Map<string, string>;
}

const NAME_END = /[\s/>]/;

export function parseXml(xml: string): XmlElement {
  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  const stack: Frame[] = [];
  let root: XmlElement | null = null;
  let i = 0;
  const rootScope = new Map<string, string>([["xml", "http://www.w3.org/XML/1998/namespace"]]);

  const appendText = (t: string) => {
    const top = stack[stack.length - 1];
    if (top) top.el.text += t;
  };
  const skipTo = (marker: string, from: number) => {
    const end = src.indexOf(marker, from);
    if (end < 0) throw new XmlParseError(`unterminated construct, expected ${marker}`);
    return end + marker.length;
  };

  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      appendText(decodeEntities(src.slice(i)));
      break;
    }
    if (lt > i) appendText(decodeEntities(src.slice(i, lt)));
    i = lt;
    if (src.startsWith("<?", i)) {
      i = skipTo("?>", i + 2);
    } else if (src.startsWith("<!--", i)) {
      i = skipTo("-->", i + 4);
    } else if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      if (end < 0) throw new XmlParseError("unterminated CDATA");
      appendText(src.slice(i + 9, end));
      i = end + 3;
    } else if (src.startsWith("<!", i)) {
      // DOCTYPE (possibly with an internal subset in [...]) — skipped, never interpreted.
      let depth = 0;
      let j = i + 2;
      for (; j < src.length; j++) {
        const c = src[j];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      i = j + 1;
    } else if (src.startsWith("</", i)) {
      const end = src.indexOf(">", i);
      if (end < 0) throw new XmlParseError("unterminated end tag");
      const name = src.slice(i + 2, end).trim();
      // Pop to the matching element (tolerates sloppy nesting).
      let k = stack.length - 1;
      while (k >= 0 && stack[k]!.el.name !== name) k--;
      if (k >= 0) stack.length = k;
      i = end + 1;
    } else {
      // Start tag.
      let j = i + 1;
      while (j < src.length && !NAME_END.test(src[j]!)) j++;
      const name = src.slice(i + 1, j);
      if (!name) throw new XmlParseError(`invalid tag at ${i}`);
      const attrs: Record<string, string> = {};
      let selfClosing = false;
      for (;;) {
        while (j < src.length && /\s/.test(src[j]!)) j++;
        if (j >= src.length) throw new XmlParseError("unterminated start tag");
        if (src[j] === ">") {
          j++;
          break;
        }
        if (src[j] === "/" && src[j + 1] === ">") {
          selfClosing = true;
          j += 2;
          break;
        }
        const eq = src.indexOf("=", j);
        if (eq < 0) throw new XmlParseError("malformed attribute");
        const attrName = src.slice(j, eq).trim();
        let q = eq + 1;
        while (/\s/.test(src[q] ?? "")) q++;
        const quote = src[q];
        if (quote !== '"' && quote !== "'") throw new XmlParseError("unquoted attribute value");
        const close = src.indexOf(quote, q + 1);
        if (close < 0) throw new XmlParseError("unterminated attribute value");
        attrs[attrName] = decodeEntities(src.slice(q + 1, close));
        j = close + 1;
      }
      const parentScope = stack[stack.length - 1]?.scope ?? rootScope;
      let scope = parentScope;
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "xmlns" || k.startsWith("xmlns:")) {
          if (scope === parentScope) scope = new Map(parentScope);
          scope.set(k === "xmlns" ? "" : k.slice(6), v);
        }
      }
      const colon = name.indexOf(":");
      const prefix = colon >= 0 ? name.slice(0, colon) : "";
      const el: XmlElement = {
        name,
        local: colon >= 0 ? name.slice(colon + 1) : name,
        ns: scope.get(prefix) ?? "",
        attrs,
        children: [],
        text: "",
      };
      const parent = stack[stack.length - 1];
      if (parent) parent.el.children.push(el);
      else if (!root) root = el;
      if (!selfClosing) stack.push({ el, scope });
      i = j;
    }
  }
  if (!root) throw new XmlParseError("no root element");
  return root;
}

const matches = (el: XmlElement, local: string, ns?: string) => el.local === local && (ns === undefined || el.ns === ns);

export function childElements(el: XmlElement, local: string, ns?: string): XmlElement[] {
  return el.children.filter((c) => matches(c, local, ns));
}

export function childElement(el: XmlElement, local: string, ns?: string): XmlElement | undefined {
  return el.children.find((c) => matches(c, local, ns));
}

export function descendants(el: XmlElement, local: string, ns?: string): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement) => {
    for (const c of e.children) {
      if (matches(c, local, ns)) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}

/** Trimmed text of the first matching child, or undefined. */
export function childText(el: XmlElement, local: string, ns?: string): string | undefined {
  const c = childElement(el, local, ns);
  return c ? c.text.trim() : undefined;
}
