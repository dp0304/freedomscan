/** What the scan engine says when it can't: a file it can't read, a browser that lacks something, a page it no longer has. */
export class EngineError extends Error {
  readonly code: "decode" | "unsupported" | "session";
  constructor(code: "decode" | "unsupported" | "session", message?: string) {
    super(message ?? code);
    this.code = code;
  }
}
