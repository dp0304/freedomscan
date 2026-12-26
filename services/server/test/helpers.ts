import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCUMENT_SCHEMA_VERSION, type DocumentMeta } from "@freedomscan/schema";
import { testFont } from "../../../packages/pdf/test/helpers/fixtures.ts";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import { createDeps, type AppDeps, type DepsOverrides } from "../src/context.ts";
import { flushOutbox } from "../src/services/notifications.ts";
import { RecordingTransport } from "../src/notify/transports.ts";
import { MemoryBlobStore } from "../src/storage/blobs.ts";
import { Keyring } from "../src/util/crypto.ts";
import { silentLogger } from "../src/util/logger.ts";
import { buildTextPdf } from "../src/util/pdf-builder.ts";
import { DAY_MS } from "../src/util/time.ts";

export class FakeClock {
  constructor(public ms = Date.parse("2026-12-21T10:00:00.000Z")) {}
  now = () => new Date(this.ms);
  advance(ms: number) {
    this.ms += ms;
  }
  advanceDays(days: number) {
    this.ms += days * DAY_MS;
  }
}

export interface TestEnv {
  deps: AppDeps;
  app: ReturnType<typeof createApp>;
  clock: FakeClock;
  mail: RecordingTransport;
  blobs: MemoryBlobStore;
  close(): void;
  call(method: string, path: string, opts?: { token?: string; json?: unknown; form?: FormData; headers?: Record<string, string> }): Promise<Response>;
  /** JSON call that asserts the status (default 200) and returns the parsed body. */
  ok<T = any>(method: string, path: string, opts?: { token?: string; json?: unknown; form?: FormData; headers?: Record<string, string>; status?: number }): Promise<T>;
  login(email: string): Promise<{ token: string; accountId: string }>;
  loginPhone(phone: string): Promise<{ token: string; accountId: string }>;
  flush(): Promise<void>;
}

/** `writes`: characters beyond the Latin ones that the server's PDF font has. */
export function makeEnv(opts: { env?: Record<string, string>; overrides?: DepsOverrides; writes?: string } = {}): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), "fs-server-test-"));
  const font = join(dir, "test-font.ttf");
  if (opts.writes) writeFileSync(font, testFont(opts.writes));
  const config = loadConfig({
    NODE_ENV: "test",
    DATA_DIR: dir,
    REGION: "intl-us",
    // A service for others, with plans and limits: what an own server has less of, tests turn on themselves.
    SELF_HOSTED: "false",
    PUBLIC_BASE_URL: "http://api.test",
    APP_BASE_URL: "http://app.test",
    PORTAL_BASE_URL: "http://portal.test",
    // The same on every machine.
    PDF_FONT_FILES: opts.writes ? font : "none",
    TZ: "UTC",
    ...opts.env,
  });
  const clock = new FakeClock();
  const mail = new RecordingTransport();
  const blobs = new MemoryBlobStore();
  const deps = createDeps(config, {
    clock,
    mailer: mail,
    sms: mail,
    push: mail,
    log: silentLogger,
    autoFlush: false,
    blobs,
    keyring: Keyring.parse(`1:${Keyring.generateKey()}`, "test-signing-secret"),
    ...opts.overrides,
  });
  const app = createApp(deps);
  const call: TestEnv["call"] = (method, path, o = {}) => {
    const headers: Record<string, string> = { ...(o.headers ?? {}) };
    if (o.token) headers.authorization = `Bearer ${o.token}`;
    let body: BodyInit | undefined;
    if (o.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(o.json);
    } else if (o.form) body = o.form;
    return Promise.resolve(app.request(path, { method, headers, body }));
  };
  const env: TestEnv = {
    deps,
    app,
    clock,
    mail,
    blobs,
    close() {
      deps.db.close();
      rmSync(dir, { recursive: true, force: true });
    },
    call,
    async ok(method, path, o = {}) {
      const res = await call(method, path, o);
      const text = await res.text();
      const want = o.status ?? 200;
      if (res.status !== want) throw new Error(`${method} ${path} → ${res.status} (wanted ${want}): ${text.slice(0, 500)}`);
      return text ? JSON.parse(text) : undefined;
    },
    async login(email) {
      await env.ok("POST", "/v1/auth/email/start", { json: { email } });
      const code = [...mail.mails].reverse().find((m) => m.to === email.toLowerCase())!.meta!.code!;
      const s = await env.ok("POST", "/v1/auth/email/verify", { json: { email, code, deviceName: "Test" } });
      return { token: s.token, accountId: s.account.id };
    },
    async loginPhone(phone) {
      await env.ok("POST", "/v1/auth/sms/start", { json: { phone } });
      const code = mail.sms[mail.sms.length - 1]!.text.match(/\d{6}/)![0];
      const s = await env.ok("POST", "/v1/auth/sms/verify", { json: { phone, code, deviceName: "Test" } });
      return { token: s.token, accountId: s.account.id };
    },
    async flush() {
      await deps.background.idle();
      await flushOutbox(deps);
    },
  };
  return env;
}

/** A small valid PDF from the server's own builder: enough for uploads. */
export function samplePdf(lines: string[] = ["Hello"], title = "Sample"): Uint8Array {
  return buildTextPdf([lines], { title });
}

export function metaFor(overrides: Partial<DocumentMeta> & { id: string }): DocumentMeta {
  return {
    schema: DOCUMENT_SCHEMA_VERSION,
    region: "intl-us",
    title: "Untitled",
    type: "other",
    capturedAt: "2026-12-20T09:00:00.000Z",
    source: { kind: "camera" },
    folder: "",
    tags: [],
    sensitivity: "normal",
    pages: 1,
    fields: [],
    reminders: [],
    version: { number: 1, author: { kind: "user" }, createdAt: "2026-12-20T09:00:00.000Z" },
    ...overrides,
  } as DocumentMeta;
}

export function uploadForm(pdf: Uint8Array, meta?: unknown, extra: Record<string, string> = {}, fileName = "scan.pdf"): FormData {
  const f = new FormData();
  f.append("file", new Blob([pdf as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), fileName);
  if (meta !== undefined) f.append("meta", JSON.stringify(meta));
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  return f;
}

/** A one-page PDF with blanks to fill in, one below the other. `label` is what the form calls it, `name` what the file does. */
export function formPdf(blanks: { name: string; label?: string; kind?: "text" | "checkbox"; max?: number }[]): Uint8Array {
  const box = "<< /Type /XObject /Subtype /Form /BBox [0 0 12 12] /Resources << >> /Length 0 >>\nstream\n\nendstream";
  const fields = blanks.map((b, i) => {
    const y = 700 - i * 40;
    const head = `<< /Type /Annot /Subtype /Widget /P 3 0 R /F 4 /T (${b.name})${b.label ? ` /TU (${b.label})` : ""} `;
    return b.kind === "checkbox"
      ? `${head}/FT /Btn /V /Off /AS /Off /Rect [60 ${y} 72 ${y + 12}] /AP << /N << /Yes 6 0 R /Off 6 0 R >> >> >>`
      : `${head}/FT /Tx /DA (/Helv 0 Tf 0 g) /Rect [60 ${y} 360 ${y + 20}]${b.max ? ` /MaxLen ${b.max}` : ""} >>`;
  });
  const refs = fields.map((_, i) => `${7 + i} 0 R`).join(" ");
  const printed = `BT /Helv 9 Tf 1 0 0 1 60 740 Tm (Please print) Tj ET ${blanks.map((b, i) => (b.label ? `BT /Helv 9 Tf 1 0 0 1 60 ${723 - i * 40} Tm (${b.label}) Tj ET` : "")).join(" ")}`;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${refs}] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 4 0 R >> >> >> >>`,
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /Helv 4 0 R >> >> /Contents 5 0 R /Annots [${refs}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${printed.length} >>\nstream\n${printed}\nendstream`,
    box,
    ...fields,
  ];
  let out = "%PDF-1.7\n";
  const at = objects.map((o, i) => {
    const pos = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return pos;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}
