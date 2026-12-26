/**
 * Headless Google Chrome (playwright-core, `channel: "chrome"`, no browser download) used as:
 *  - an HTML/CSS renderer for the ground-truth documents (real CJK system fonts),
 *  - an image codec (JPEG/PNG encode via OffscreenCanvas.convertToBlob, decode via
 *    createImageBitmap) so scene photos go through a real JPEG round trip,
 *  - a screenshotter for the contact sheets.
 * Binary data moves over a tiny localhost HTTP server (much faster than CDP JSON).
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright-core";
import type { Img } from "./img.ts";

const HELPER_HTML = `<!doctype html><meta charset="utf-8"><title>bench codec</title><script>
async function getBuf(id) { const r = await fetch('/blob/' + id); return r.arrayBuffer(); }
function b64(blob) {
  return new Promise((ok, bad) => {
    const r = new FileReader();
    r.onload = () => { const s = r.result; ok(s.slice(s.indexOf(',') + 1)); };
    r.onerror = () => bad(r.error);
    r.readAsDataURL(blob);
  });
}
window.encodeRaw = async (id, w, h, type, quality) => {
  const buf = await getBuf(id);
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.putImageData(new ImageData(new Uint8ClampedArray(buf), w, h), 0, 0);
  const blob = await c.convertToBlob(quality == null ? { type } : { type, quality });
  return b64(blob);
};
// App capture path: decode the camera JPEG at a reduced size (high-quality resampling, like
// expo-image-manipulator), re-encode as JPEG q (the app saves 0.92), decode → RGBA.
window.scaleJpeg = async (id, w, h, q) => {
  const blob = new Blob([await getBuf(id)]);
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const jpg = q == null ? null : await c.convertToBlob({ type: 'image/jpeg', quality: q });
  let d;
  if (jpg) {
    const b2 = await createImageBitmap(jpg, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c2 = new OffscreenCanvas(w, h);
    const g2 = c2.getContext('2d', { willReadFrequently: true });
    g2.drawImage(b2, 0, 0);
    d = g2.getImageData(0, 0, w, h);
  } else d = g.getImageData(0, 0, w, h);
  return b64(new Blob([d.data]));
};
// Decoded pixels come back as base64 over CDP: measured ~3x faster than a fetch POST upload.
window.decode = async (id) => {
  const blob = new Blob([await getBuf(id)]);
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height);
  return [bmp.width, bmp.height, await b64(new Blob([d.data]))];
};
</script>`;

export class Chrome {
  private server!: http.Server;
  private base = "";
  private browser!: Browser;
  private helper!: Page;
  private renderPage: Page | null = null;
  private store = new Map<string, Buffer>();
  private docs = new Map<string, string>();
  private dirs = new Map<string, string>();
  private seq = 0;

  static async launch(): Promise<Chrome> {
    const c = new Chrome();
    await c.start();
    return c;
  }

  private async start(): Promise<void> {
    this.server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (url.pathname === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(HELPER_HTML);
        return;
      }
      if (url.pathname.startsWith("/doc/")) {
        const html = this.docs.get(url.pathname.slice(5));
        res.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
        res.end(html ?? "not found");
        return;
      }
      if (url.pathname.startsWith("/files/")) {
        const [, , name, ...rest] = url.pathname.split("/");
        const root = this.dirs.get(name);
        const file = root ? path.resolve(root, decodeURIComponent(rest.join("/"))) : "";
        if (!root || !file.startsWith(root + path.sep) || !fs.existsSync(file)) {
          res.writeHead(404);
          res.end();
          return;
        }
        const ext = path.extname(file).toLowerCase();
        res.writeHead(200, { "content-type": ext === ".png" ? "image/png" : ext === ".svg" ? "image/svg+xml" : "image/jpeg" });
        res.end(fs.readFileSync(file));
        return;
      }
      if (url.pathname.startsWith("/blob/")) {
        const id = url.pathname.slice(6);
        if (req.method === "POST") {
          const chunks: Buffer[] = [];
          req.on("data", (c: Buffer) => chunks.push(c));
          req.on("end", () => {
            this.store.set(id, Buffer.concat(chunks));
            res.writeHead(200);
            res.end("ok");
          });
          return;
        }
        const b = this.store.get(id);
        if (!b) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": b.length });
        res.end(b);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((ok) => this.server.listen(0, "127.0.0.1", ok));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: ["--font-render-hinting=none", "--disable-lcd-text", "--force-color-profile=srgb"],
    });
    const ctx = await this.browser.newContext({ deviceScaleFactor: 1 });
    this.helper = await ctx.newPage();
    await this.helper.goto(this.base + "/");
  }

  /** Serve a directory's files at `${base}/files/<name>/…` (contact sheets reference outputs). */
  serveDir(name: string, dir: string): string {
    this.dirs.set(name, path.resolve(dir));
    return `${this.base}/files/${name}/`;
  }

  private id(): string {
    return `b${++this.seq}`;
  }

  /** Encode RGBA → JPEG/PNG bytes. quality 0..1 (JPEG only). */
  async encode(img: Img, type: "image/jpeg" | "image/png" | "image/webp", quality?: number): Promise<Buffer> {
    const inId = this.id();
    this.store.set(inId, Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength));
    const s = (await this.helper.evaluate(
      ([a, w, h, t, q]) => (window as unknown as { encodeRaw: Function }).encodeRaw(a, w, h, t, q),
      [inId, img.width, img.height, type, quality ?? null] as const,
    )) as string;
    this.store.delete(inId);
    return Buffer.from(s, "base64");
  }

  async decode(bytes: Buffer | Uint8Array): Promise<Img> {
    const inId = this.id();
    this.store.set(inId, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const [w, h, s] = (await this.helper.evaluate(
      (a) => (window as unknown as { decode: Function }).decode(a),
      inId,
    )) as [number, number, string];
    this.store.delete(inId);
    const raw = Buffer.from(s, "base64");
    return { width: w, height: h, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength) };
  }

  /** Decode a JPEG resized to w×h (high quality), optionally re-encoded as JPEG q. */
  async scaleJpeg(bytes: Buffer | Uint8Array, w: number, h: number, q: number | null): Promise<Img> {
    const inId = this.id();
    this.store.set(inId, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const s = (await this.helper.evaluate(
      ([a, ww, hh, qq]) => (window as unknown as { scaleJpeg: Function }).scaleJpeg(a, ww, hh, qq),
      [inId, w, h, q] as const,
    )) as string;
    this.store.delete(inId);
    const raw = Buffer.from(s, "base64");
    return { width: w, height: h, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.byteLength) };
  }

  /** JPEG round trip (what a phone camera / WeChat does to a photo). */
  async jpegRoundTrip(img: Img, quality: number): Promise<{ image: Img; bytes: Buffer }> {
    const bytes = await this.encode(img, "image/jpeg", quality);
    return { image: await this.decode(bytes), bytes };
  }

  private async page(): Promise<Page> {
    if (!this.renderPage) {
      const ctx = await this.browser.newContext({ deviceScaleFactor: 1 });
      this.renderPage = await ctx.newPage();
    }
    return this.renderPage;
  }

  /**
   * Render a full HTML document at exactly width×height device pixels. `prepare` runs in the page
   * before the screenshot (e.g. toggling mask classes); several screenshots can be taken from
   * one load via `variants`.
   */
  async renderHtml(
    html: string,
    width: number,
    height: number,
    variants: (string | null)[] = [null],
    opts: { transparent?: boolean } = {},
  ): Promise<Img[]> {
    const page = await this.page();
    const docId = this.id();
    this.docs.set(docId, html);
    await page.setViewportSize({ width, height });
    await page.goto(`${this.base}/doc/${docId}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const out: Img[] = [];
    for (const v of variants) {
      await page.evaluate((cls) => {
        document.documentElement.className = cls ?? "";
        return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }, v);
      const png = await page.screenshot({ type: "png", fullPage: false, timeout: 120000, omitBackground: !!opts.transparent && v === null });
      out.push(await this.decode(png));
    }
    this.docs.delete(docId);
    return out;
  }

  /** Screenshot an HTML page (contact sheets) straight to JPEG. Height = page content height. */
  async htmlToJpeg(html: string, width: number, quality: number): Promise<Buffer> {
    const page = await this.page();
    const docId = this.id();
    this.docs.set(docId, html);
    await page.setViewportSize({ width, height: 400 });
    await page.goto(`${this.base}/doc/${docId}`, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    const buf = await page.screenshot({ type: "jpeg", quality: Math.round(quality * 100), fullPage: true });
    this.docs.delete(docId);
    return buf;
  }

  async close(): Promise<void> {
    await this.browser.close().catch(() => {});
    await new Promise<void>((ok) => this.server.close(() => ok()));
  }
}
