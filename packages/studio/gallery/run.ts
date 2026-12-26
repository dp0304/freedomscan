/**
 * Renders the templates to PNG files and contact sheets, in Google Chrome, inside a Worker.
 *
 *   node gallery/run.ts --out <folder>                       everything, three languages
 *   node gallery/run.ts --out <folder> --only card --langs en --aspects 3:4,1:1 --photo both
 *   node gallery/run.ts --out <folder> --only card-mid-autumn,stamp --width 900
 *   … --fonts android --android-fonts <folder>               with the fonts of an Android phone
 */
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { TEMPLATES } from "../src/compose/registry/index.ts";
import type { CardAspect, Lang } from "../src/compose/types.ts";
import type { Job } from "./worker.ts";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] as string) : fallback;
};
const list = (name: string, fallback: string): string[] => opt(name, fallback).split(",").filter(Boolean);

const out = resolve(opt("out", "gallery-out"));
const only = list("only", "");
const langs = list("langs", "zh-Hant,zh-Hans,en") as Lang[];
const aspects = list("aspects", "3:4") as CardAspect[];
const photo = opt("photo", "yes");
const fonts = opt("fonts", "apple");
const fontDir = opt("android-fonts", "");
const cols = Number(opt("cols", "5"));
const tile = Number(opt("tile", "300"));
const picture = opt("picture", "");
const sheetName = opt("sheet", "sheet");
const perSheet = Number(opt("per-sheet", "20"));

/** Size of one picture by group: enough to judge type and spacing. */
const WIDTH: Record<string, number> = { card: 900, stamp: 900, collage: 900, long: 720, evidence: 1240, resume: 1240, document: 1240, id: 900, qr: 720, barcode: 720 };

const wanted = TEMPLATES.filter((t) => only.length === 0 || only.includes(t.group) || only.includes(t.id));
const jobs: Job[] = [];
for (const t of wanted) {
  for (const aspect of t.aspects ? aspects : [undefined]) {
    for (const withPhoto of photo === "both" ? [true, false] : [photo === "yes"]) {
      if (photo === "both" && !withPhoto && !t.slots.some((s) => s.kind === "photo")) continue;
      for (const lang of langs) {
        const name = [t.id, aspect?.replace(":", "x"), lang, withPhoto ? "" : "nophoto"].filter(Boolean).join("_");
        jobs.push({ name, template: t.id, lang, width: Number(opt("width", String(WIDTH[t.group] ?? 900))), ...(aspect ? { aspect } : {}), photo: withPhoto, ...(picture && withPhoto ? { picture: `/picture` } : {}) });
      }
    }
  }
}

const bundle = await build({ entryPoints: [join(here, "worker.ts")], bundle: true, write: false, format: "iife", platform: "browser", target: ["chrome91", "safari16.4"], charset: "utf8", logLevel: "warning" });
const code = bundle.outputFiles[0]!.text;

mkdirSync(out, { recursive: true });
const saved = new Map<string, Buffer>();
const TYPES: Record<string, string> = { ttf: "font/ttf", otf: "font/otf", png: "image/png", jpg: "image/jpeg" };
const server = createServer((req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0] as string);
  if (req.method === "POST" && path.startsWith("/save/")) {
    const parts: Buffer[] = [];
    req.on("data", (b: Buffer) => parts.push(b));
    req.on("end", () => {
      const png = Buffer.concat(parts);
      saved.set(path.slice(6), png);
      writeFileSync(join(out, `${path.slice(6)}.png`), png);
      res.end("ok");
    });
    return;
  }
  const send = (type: string, body: string | Buffer) => {
    res.setHeader("content-type", type);
    res.end(body);
  };
  if (path === "/worker.js") send("text/javascript; charset=utf-8", code);
  else if (path === "/picture") send(TYPES[picture.split(".").pop() ?? "jpg"] ?? "image/jpeg", readFileSync(picture));
  else if (path.startsWith("/fonts/")) send(TYPES[path.split(".").pop() ?? ""] ?? "font/otf", readFileSync(join(fontDir, path.slice(7))));
  else if (path.startsWith("/img/")) send("image/png", saved.get(path.slice(5)) ?? Buffer.alloc(0));
  else send("text/html; charset=utf-8", "<!doctype html><title>gallery</title>");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await chromium.launch({ channel: "chrome" });
let failed = 0;
try {
  const page = await browser.newPage();
  page.on("console", (m) => console.log(`[page] ${m.text()}`));
  await page.goto(base);
  await page.evaluate(
    ([android]) =>
      new Promise<void>((ok, bad) => {
        const w = new Worker("/worker.js");
        (window as unknown as { w: Worker }).w = w;
        w.onerror = (e) => bad(new Error(e.message));
        w.onmessage = (e) => (e.data.ready ? ok() : bad(new Error(e.data.error)));
        w.postMessage({ start: { androidFonts: android } });
      }),
    [fonts === "android"] as const,
  );
  const t0 = Date.now();
  let slowest = { name: "", ms: 0 };
  for (const job of jobs) {
    const r = await page.evaluate(
      (j) =>
        new Promise<{ ms?: number; error?: string }>((ok) => {
          const w = (window as unknown as { w: Worker }).w;
          w.onmessage = (e) => ok(e.data);
          w.postMessage({ job: j });
        }),
      job,
    );
    if (r.error) {
      failed++;
      console.error(`✗ ${job.name}\n${r.error}`);
    } else if ((r.ms ?? 0) > slowest.ms) slowest = { name: job.name, ms: r.ms ?? 0 };
  }
  console.log(`${jobs.length - failed} of ${jobs.length} pictures in ${((Date.now() - t0) / 1000).toFixed(1)} s, slowest ${slowest.name} ${slowest.ms} ms`);

  const done = jobs.filter((j) => saved.has(j.name));
  for (let s = 0; s * perSheet < done.length; s++) {
    const part = done.slice(s * perSheet, (s + 1) * perSheet);
    const html = `<!doctype html><meta charset="utf-8"><style>
      body{margin:0;padding:24px;background:#C9CDD6;font:500 13px "Helvetica Neue",sans-serif;color:#2b3345;width:max-content}
      .g{display:grid;grid-template-columns:repeat(${Math.min(cols, part.length)},${tile}px);gap:22px 20px;align-items:start}
      img{width:100%;display:block;box-shadow:0 6px 22px rgba(20,28,50,.22);background-image:conic-gradient(#e6e6ea 25%,#fff 0 50%,#e6e6ea 0 75%,#fff 0);background-size:16px 16px}
      p{margin:8px 0 0}</style><div class="g">${part.map((j) => `<div><img src="/img/${encodeURIComponent(j.name)}"><p>${j.name}</p></div>`).join("")}</div>`;
    const sheet = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: Number(opt("scale", "1")) });
    await sheet.goto(base);
    await sheet.setContent(html, { waitUntil: "load" });
    const size = await sheet.evaluate(() => ({ w: document.body.offsetWidth, h: document.body.offsetHeight }));
    await sheet.setViewportSize({ width: size.w, height: size.h });
    const file = join(out, `${sheetName}${done.length > perSheet ? `-${s + 1}` : ""}.png`);
    await sheet.screenshot({ path: file });
    await sheet.close();
    console.log(file);
  }
} finally {
  await browser.close();
  server.close();
}
process.exitCode = failed ? 1 : 0;
