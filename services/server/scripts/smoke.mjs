// Runs dist/ from a folder outside the repository, the way it is shipped: signs in, stores a PDF, finds it by
// the text on its page, takes a paper by link. What the bundle lacks shows here and not on somebody's server.
//   node build.mjs && node scripts/smoke.mjs
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTextPdf } from "../src/util/pdf-builder.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "freedomscan-smoke-"));
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port: free } = probe.address();
    probe.close(() => done(free));
  });
});
cpSync(join(here, "../dist"), join(dir, "app"), { recursive: true });

let log = "";
const server = spawn(process.execPath, ["main.js"], {
  cwd: join(dir, "app"),
  env: { PATH: process.env.PATH, HOME: dir, NODE_ENV: "development", HOST: "127.0.0.1", PORT: String(port), DATA_DIR: join(dir, "data"), REGION: "intl-us", SELF_HOSTED: "true", MAIL_TRANSPORT: "console", PUBLIC_BASE_URL: `http://127.0.0.1:${port}` },
});
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));

const until = async (what, look) => {
  for (let i = 0; i < 150; i++) {
    const got = await look();
    if (got) return got;
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no ${what}`);
};
const call = async (method, path, { token, json, form, headers } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(json ? { "content-type": "application/json" } : {}) },
    ...(json ? { body: JSON.stringify(json) } : form ? { body: form } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : undefined;
};

try {
  await until("answer from /v1/health", () => fetch(`http://127.0.0.1:${port}/v1/health`).then((r) => r.ok, () => false));
  const email = "smoke@example.com";
  await call("POST", "/v1/auth/email/start", { json: { email } });
  const code = await until("sign-in code in the log", () => /\b(\d{6})\b/.exec(log.slice(log.indexOf("sign-in code")))?.[1]);
  const { token } = await call("POST", "/v1/auth/email/verify", { json: { email, code, deviceName: "smoke" } });
  const form = new FormData();
  form.append("file", new Blob([buildTextPdf([["Rental agreement"], ["Tenant: Maple Placeholder"]])], { type: "application/pdf" }), "lease.pdf");
  const doc = await call("POST", "/v1/documents", { token, form });
  if (doc.pages !== 2) throw new Error(`the PDF has 2 pages, the server says ${doc.pages}`);
  const { hits } = await call("GET", "/v1/search?q=maple", { token });
  if (hits.length !== 1 || hits[0].snippets[0]?.page !== 2) throw new Error("the text on page 2 is not found: pdf.js is missing or broken");
  // Pages are drawn, for the lists and for blacking out: that takes the worker beside main.js, pdf.js and the canvas.
  const picture = await fetch(`http://127.0.0.1:${port}${doc.thumbnailUrl}`, { headers: { authorization: `Bearer ${token}` } });
  if (!picture.ok || Buffer.from(await picture.arrayBuffer()).toString("latin1", 8, 12) !== "WEBP") throw new Error("the first page can't be drawn: the worker, pdf.js or the canvas is missing");
  // The same worker reads what comes by link.
  const [{ id: destinationFolderId }] = await call("GET", "/v1/folders", { token });
  const items = [{ id: "a", name: "Paper", required: true }];
  const link = await call("POST", "/v1/inbox-links", { token, json: { name: "Papers", items, destinationFolderId, expiresAt: new Date(Date.now() + 86_400_000).toISOString(), verification: "none", notifyOnSubmission: false } });
  const papers = `/v1/public/inbox/${link.url.split("/").pop()}/submissions`;
  const { submissionId, uploadToken } = await call("POST", papers, { json: { senderName: "Smoke" } });
  const headers = { "x-upload-token": uploadToken };
  const paper = new FormData();
  paper.append("itemId", "a");
  paper.append("file", new Blob([buildTextPdf([["Example Bakery LLC", "Pay stub", "Pay date: 12/18/2026", "Gross pay: $2,150.00", "Net pay: $1,702.35"]])]), "pay.pdf");
  await call("POST", `${papers}/${submissionId}/files`, { form: paper, headers });
  const { files } = await call("POST", `${papers}/${submissionId}/submit`, { json: {}, headers });
  const { type, fields } = await call("GET", `/v1/documents/${files[0].documentId}`, { token });
  if (type !== "pay_stub" || !fields.some((f) => f.key === "netPay" && f.value === 1702.35)) throw new Error(`a pay stub that came by link was not read: it is "${type}"`);
  // The web app and the pages behind links, when they were built too (`build:site`): each with the script it names.
  const site = existsSync(join(dir, "app/site"));
  if (site) {
    for (const [path, scripts] of [["/", "/assets/"], ["/s/abc", "/portal/assets/"]]) {
      const page = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { accept: "text/html" } }).then((r) => r.text());
      const script = /<script type="module"[^>]* src="([^"]+)"/.exec(page)?.[1];
      if (!script?.startsWith(scripts)) throw new Error(`${path} is not the page it should be: ${page.slice(0, 200)}`);
      const js = await fetch(`http://127.0.0.1:${port}${script}`);
      if (!js.ok || !js.headers.get("content-type")?.startsWith("text/javascript")) throw new Error(`${path} names a script that is not there: ${script}`);
    }
  }
  console.log(`dist/ works on its own: signed in, stored a PDF, found the text on its second page, drew the first, read a paper that came by link${site ? ", web app and link pages are there" : ""}`);
} catch (err) {
  console.error(`${err instanceof Error ? err.message : err}\n--- server log\n${log.slice(-3000)}`);
  process.exitCode = 1;
} finally {
  server.kill("SIGTERM");
  await new Promise((done) => (server.exitCode !== null ? done() : server.once("exit", done)));
  rmSync(dir, { recursive: true, force: true });
}
