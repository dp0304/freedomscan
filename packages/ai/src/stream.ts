/**
 * Reading answers piece by piece without `TextDecoder` (missing or without streaming support in
 * some Hermes set-ups). One parser takes what the APIs send: server-sent events, one JSON object
 * per line (Ollama), or a single JSON body from a server that ignored `stream: true`.
 */

/** UTF-8 → string across chunk borders. Invalid bytes become U+FFFD, a leading BOM is dropped. */
export class Utf8Decoder {
  private need = 0;
  private code = 0;
  private min = 0;
  private started = false;

  push(bytes: Uint8Array): string {
    let out = "";
    let units: number[] = [];
    const put = (cp: number): void => {
      if (!this.started) {
        this.started = true;
        if (cp === 0xfeff) return;
      }
      if (cp > 0xffff) units.push(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
      else units.push(cp);
      if (units.length > 4096) {
        out += String.fromCharCode.apply(null, units);
        units = [];
      }
    };
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      if (this.need > 0) {
        if ((b & 0xc0) === 0x80) {
          this.code = (this.code << 6) | (b & 0x3f);
          if (--this.need === 0) put(this.code < this.min || this.code > 0x10ffff || (this.code >= 0xd800 && this.code < 0xe000) ? 0xfffd : this.code);
          continue;
        }
        this.need = 0;
        put(0xfffd);
      }
      if (b < 0x80) put(b);
      else if (b >= 0xc2 && b < 0xe0) this.start(1, b & 0x1f, 0x80);
      else if (b >= 0xe0 && b < 0xf0) this.start(2, b & 0x0f, 0x800);
      else if (b >= 0xf0 && b < 0xf5) this.start(3, b & 0x07, 0x10000);
      else put(0xfffd);
    }
    return units.length > 0 ? out + String.fromCharCode.apply(null, units) : out;
  }

  /** The rest: an unfinished character at the very end. */
  end(): string {
    const cut = this.need > 0;
    this.need = 0;
    return cut ? "\ufffd" : "";
  }

  private start(need: number, code: number, min: number): void {
    this.need = need;
    this.code = code;
    this.min = min;
  }
}

/** Splits a body into JSON events. Feed pieces with `push`, then call `end`. */
export class EventParser {
  private readonly emit: (data: unknown) => void;
  private buffer = "";
  private data: string[] = [];
  /** Lines that are not SSE: a JSON body spread over several lines. */
  private plain: string[] = [];

  constructor(emit: (data: unknown) => void) {
    this.emit = emit;
  }

  push(text: string): void {
    this.buffer += text;
    let from = 0;
    for (;;) {
      const nl = this.buffer.indexOf("\n", from);
      if (nl < 0) break;
      this.line(this.buffer.slice(from, this.buffer.charAt(nl - 1) === "\r" && nl > from ? nl - 1 : nl));
      from = nl + 1;
    }
    this.buffer = this.buffer.slice(from);
  }

  /** Returns false when the body was neither events nor JSON. */
  end(): boolean {
    if (this.buffer) this.line(this.buffer);
    this.buffer = "";
    this.flush();
    if (this.plain.length === 0) return true;
    const body = parse(this.plain.join("\n"));
    this.plain = [];
    if (body === undefined) return false;
    this.emit(body);
    return true;
  }

  private line(line: string): void {
    if (line === "") return this.flush();
    if (this.plain.length === 0) {
      if (line.startsWith("data:")) {
        this.data.push(line.slice(line.charAt(5) === " " ? 6 : 5));
        return;
      }
      if (/^(event|id|retry):|^:/.test(line)) return;
      const whole = line.charAt(0) === "{" ? parse(line) : undefined;
      if (whole !== undefined) return this.emit(whole);
    }
    this.plain.push(line);
  }

  private flush(): void {
    if (this.data.length === 0) return;
    const text = this.data.join("\n");
    this.data = [];
    if (text.trim() === "[DONE]") return;
    const value = parse(text);
    if (value !== undefined) this.emit(value);
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** For `AiImage.base64`, where neither `btoa` nor `Buffer` is at hand. */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]! + (b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!) + (c === undefined ? "=" : B64[c & 63]!);
    if (out.length > 8192) {
      parts.push(out);
      out = "";
    }
  }
  parts.push(out);
  return parts.join("");
}
