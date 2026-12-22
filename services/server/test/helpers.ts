import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DOCUMENT_SCHEMA_VERSION, type DocumentMeta } from "@freedomscan/schema";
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

export function makeEnv(opts: { env?: Record<string, string>; overrides?: DepsOverrides } = {}): TestEnv {
  const dir = mkdtempSync(join(tmpdir(), "fs-server-test-"));
  const config = loadConfig({
    NODE_ENV: "test",
    DATA_DIR: dir,
    REGION: "intl-us",
    PUBLIC_BASE_URL: "http://api.test",
    APP_BASE_URL: "http://app.test",
    PORTAL_BASE_URL: "http://portal.test",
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

/** A small valid PDF (the server's own builder) — fine for upload tests while @freedomscan/pdf is a stub. */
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
